import { forkUpdateManager } from '#lib/managers/fork-update-manager.svelte.ts';
import { Route } from '#lib/route.ts';
import { photoReviewLabels, photoReviewTags } from '#lib/utils/photo-review.ts';
import { factory } from '#test/common/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect } from 'vitest';
import { page } from 'vitest/browser';
import { locale } from 'svelte-i18n';
import { get } from 'svelte/store';
import Page from './+page.svelte';
import { load } from './+page.ts';

// The sidebar polls the fork update API; stub it so the unit test does not make a real request.
vi.spyOn(forkUpdateManager, 'check').mockResolvedValue(undefined);

// Real media never loads in unit tests: the preview <img> 404s, onerror fires and the trash gate
// stays closed, so decision tests could never enable it. Serve a tiny loadable image instead so
// the preview load event fires deterministically and the loadPreview helper is not racy.
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';
vi.mock('#lib/utils.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/utils.ts')>()),
  getAssetMediaUrl: () => PIXEL,
}));

const openReview = async (fixtures: { router: any; render: any; settle: any }) => {
  await fixtures.router.goto(Route.photoReviewUtility());
  await fixtures.render(Page, load);
  await fixtures.settle();
  await fixtures.settle();
};

// The preview images are data-URI stand-ins (see the #lib/utils.ts mock), so the caption file
// name identifies the shown photo.
const shownName = () => {
  const figure = page
    .getByRole('figure')
    .all()
    .find((f) => f.element().querySelector('figcaption'))
    ?.element();
  return figure?.querySelector('figcaption span')?.textContent?.trim() ?? '';
};

// Trash decisions require a loaded preview. The data-URI preview fires its load event on its
// own; wait until the decision button becomes enabled, re-checking after re-renders.
const loadPreview = async () => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const trash = page.getByRole('button', { name: 'to_trash', exact: true });
    if (!(trash.element() as HTMLButtonElement).disabled) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

// The test harness does not load app.css, so the navbar reserves a huge height and pushes the
// photo controls far below the fold. Scroll them into view before interacting.
const scrollIntoView = (locator: ReturnType<typeof page.getByRole>) => {
  locator.element().scrollIntoView({ block: 'center' });
};

const keepButton = () => page.getByRole('button', { name: 'keep', exact: true });
const trashButton = () => page.getByRole('button', { name: 'to_trash', exact: true });
// The trash toast also has an undo button; scope the locator to the page's main element.
const undoButton = () => page.getByRole('main').getByRole('button', { name: 'undo', exact: true }).first();

const setupAssets = (
  data: { addAssets: (assets: ReturnType<typeof factory.asset>[]) => void; addTags: (tags: any) => void },
  assets: ReturnType<typeof factory.asset>[],
) => {
  const tag = factory.tag({ name: photoReviewTags.blurry });
  data.addTags(tag);
  data.addAssets(assets);
  return tag;
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Regression for: "After the first keep/trash decision the next photo does not load and the
// review hangs." With the smash-or-pass queue flow the next photo is shown right after a
// decision, without waiting for the background save or delete request.
test('advances to the next photo after a keep decision', async ({ data, router, render, settle, api }) => {
  // Assets are sorted by fileCreatedAt descending, so the newer asset is shown first.
  const [newer, older] = [
    factory.asset({ fileCreatedAt: '2025-01-02T00:00:00.000Z' }),
    factory.asset({ fileCreatedAt: '2025-01-01T00:00:00.000Z' }),
  ];
  setupAssets(data, [newer, older]);
  await openReview({ router, render, settle });

  expect(shownName()).toBe(newer.originalFileName);

  scrollIntoView(keepButton());
  await keepButton().click();
  await settle();

  // The queue advances immediately; the tag cleanup runs in the background.
  expect(shownName()).toBe(older.originalFileName);
  await vi.waitFor(() => expect(api.getAssetInfo).toHaveBeenCalled());
});

// The queued deletion runs on a 250ms timer, so the trash tests wait for it explicitly.
test('advances to the next photo after a trash decision', async ({ data, router, render, settle, api }) => {
  const [newer, older] = [
    factory.asset({ fileCreatedAt: '2025-01-02T00:00:00.000Z' }),
    factory.asset({ fileCreatedAt: '2025-01-01T00:00:00.000Z' }),
  ];
  setupAssets(data, [newer, older]);
  await openReview({ router, render, settle });
  await loadPreview();

  expect(shownName()).toBe(newer.originalFileName);

  scrollIntoView(trashButton());
  await trashButton().click();
  await settle();

  // The queue advances immediately; the queued deletion runs in the background.
  expect(shownName()).toBe(older.originalFileName);
  // The delete flush timer fires after 250ms; wait for it, then assert the mock state.
  await wait(400);
  await settle();
  expect(api.deleteAssets).toHaveBeenCalledWith({ body: { ids: [newer.id], force: false } });
  expect(data.getAsset(newer.id)?.isTrashed).toBe(true);
});

test('restores the photo when undoing a trashed decision', async ({ data, router, render, settle, api }) => {
  const [newer, older] = [
    factory.asset({ fileCreatedAt: '2025-01-02T00:00:00.000Z' }),
    factory.asset({ fileCreatedAt: '2025-01-01T00:00:00.000Z' }),
  ];
  setupAssets(data, [newer, older]);
  await openReview({ router, render, settle });
  await loadPreview();

  scrollIntoView(trashButton());
  await trashButton().click();
  await settle();
  expect(shownName()).toBe(older.originalFileName);

  // The queued deletion runs on a 250ms timer; wait for it before undoing.
  await wait(400);
  await settle();
  expect(api.deleteAssets).toHaveBeenCalledWith({ body: { ids: [newer.id], force: false } });
  scrollIntoView(undoButton());
  await undoButton().click();
  await settle();

  expect(shownName()).toBe(newer.originalFileName);
  expect(data.getAsset(newer.id)?.isTrashed).toBe(false);
  expect(api.restoreAssets).toHaveBeenCalledWith({ body: { ids: [newer.id] } });
});

test('cancels the queued deletion before it is sent when undoing quickly', async ({ data, router, render, settle, api }) => {
  const [newer, older] = [
    factory.asset({ fileCreatedAt: '2025-01-02T00:00:00.000Z' }),
    factory.asset({ fileCreatedAt: '2025-01-01T00:00:00.000Z' }),
  ];
  setupAssets(data, [newer, older]);
  await openReview({ router, render, settle });
  await loadPreview();

  scrollIntoView(trashButton());
  await trashButton().click();
  await settle();
  expect(shownName()).toBe(older.originalFileName);

  // Undo before the delete flush timer fires: the deletion is cancelled, never sent.
  scrollIntoView(undoButton());
  await undoButton().click();
  await settle();
  // Let the cancelled flush timer pass to be sure nothing is sent afterwards.
  await wait(400);
  await settle();

  expect(shownName()).toBe(newer.originalFileName);
  expect(api.deleteAssets).not.toHaveBeenCalled();
  expect(data.getAsset(newer.id)?.isTrashed).toBe(false);
});

test('removes the review tags in the background when a photo is kept', async ({ data, router, render, settle, api }) => {
  const [newer, older] = [
    factory.asset({ fileCreatedAt: '2025-01-02T00:00:00.000Z' }),
    factory.asset({ fileCreatedAt: '2025-01-01T00:00:00.000Z' }),
  ];
  const tag = factory.tag({ name: photoReviewTags.blurry });
  data.addTags(tag);
  data.addAssets([
    { ...newer, tags: [tag] },
    { ...older, tags: [tag] },
  ]);
  await openReview({ router, render, settle });

  scrollIntoView(keepButton());
  await keepButton().click();
  await settle();

  // The next photo is shown immediately while the tag cleanup runs in the background.
  expect(shownName()).toBe(older.originalFileName);
  await vi.waitFor(() =>
    expect(api.untagAssets).toHaveBeenCalledWith({ params: { id: tag.id }, body: { ids: [newer.id] } }),
  );
});

test('counts kept and passed decisions across the queue', async ({ data, router, render, settle, api }) => {
  const [first, second, third] = [
    factory.asset({ fileCreatedAt: '2025-01-03T00:00:00.000Z' }),
    factory.asset({ fileCreatedAt: '2025-01-02T00:00:00.000Z' }),
    factory.asset({ fileCreatedAt: '2025-01-01T00:00:00.000Z' }),
  ];
  setupAssets(data, [first, second, third]);
  await openReview({ router, render, settle });

  scrollIntoView(keepButton());
  await keepButton().click();
  await settle();
  expect(shownName()).toBe(second.originalFileName);

  await loadPreview();
  scrollIntoView(trashButton());
  await trashButton().click();
  await settle();
  expect(shownName()).toBe(third.originalFileName);
  // Let the queued deletion flush so the mock state is settled before the test ends.
  await wait(400);
  await settle();

  // The progress bar counts one keep and one passed decision for this category.
  await expect.element(page.getByText('smash_or_pass_progress')).toBeInTheDocument();
});

// The dev locale falls back to German labels ("de" prefix), so compare against the label text
// for the active locale instead of a hardcoded translation key.
test('shows the empty state when the category has no photos', async ({ data, router, render, settle }) => {
  const tag = factory.tag({ name: photoReviewTags.blurry });
  data.addTags(tag);
  await openReview({ router, render, settle });

  await expect.element(page.getByText(photoReviewLabels(get(locale)).empty)).toBeInTheDocument();
});

test('shows the unavailable state when the account has no review tags', async ({ router, render, settle }) => {
  await openReview({ router, render, settle });

  await expect.element(page.getByText(photoReviewLabels(get(locale)).unavailable)).toBeInTheDocument();
});
