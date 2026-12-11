import { forkUpdateManager } from '#lib/managers/fork-update-manager.svelte.ts';
import { Route } from '#lib/route.ts';
import { photoReviewTags } from '#lib/utils/photo-review.ts';
import { factory } from '#test/common/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect } from 'vitest';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import { load } from './+page.ts';

// The sidebar polls the fork update API; stub it so the unit test does not make a real request.
vi.spyOn(forkUpdateManager, 'check').mockResolvedValue(undefined);

// Regression for: "After the first keep/trash decision the next photo does not load and the
// review hangs." The mock search handler always returns nextCursor: null, so the queue is
// exhausted after the first page. A decision must still advance to the next photo instead of
// leaving the review stuck on the loading state.
test('advances to the next photo after a keep decision', async ({ data, router, render, settle }) => {
  // Assets are sorted by fileCreatedAt descending, so the newer asset is shown first.
  const [newer, older] = [
    factory.asset({ fileCreatedAt: '2025-01-02T00:00:00.000Z' }),
    factory.asset({ fileCreatedAt: '2025-01-01T00:00:00.000Z' }),
  ];
  const tag = factory.tag({ name: photoReviewTags.blurry });
  data.addTags(tag);
  data.addAssets([newer, older]);

  await router.goto(Route.photoReviewUtility());
  await render(Page, load);
  await settle();
  await settle();

  // Media does not load in unit tests, so the preview image never becomes visible. The
  // caption still renders the file name, which identifies the currently shown photo.
  await expect.element(page.getByText(newer.originalFileName, { exact: true })).toBeInTheDocument();

  const keepButton = page.getByRole('button', { name: 'keep', exact: true });
  await keepButton.click();
  await settle();

  await expect.element(page.getByText(older.originalFileName, { exact: true })).toBeInTheDocument();
});
