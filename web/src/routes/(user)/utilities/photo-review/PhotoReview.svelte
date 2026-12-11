<script lang="ts">
  import UserPageLayout from '#lib/components/layouts/UserPageLayout.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { featureFlagsManager } from '#lib/managers/feature-flags-manager.svelte.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { handleError } from '#lib/utils/handle-error.ts';
  import { photoReviewLabels, photoReviewTags, type PhotoReviewCategory } from '#lib/utils/photo-review.ts';
  import {
    AssetMediaSize,
    AssetTypeEnum,
    AssetVisibility,
    BulkIdErrorReason,
    deleteAssets,
    getAllTags,
    getAssetInfo,
    restoreAssets,
    searchAssets,
    searchRandom,
    tagAssets,
    untagAssets,
    type AssetResponseDto,
    type SearchFilter,
    type TagResponseDto,
  } from '@immich/sdk';
  import { Icon, modalManager, toastManager } from '@immich/ui';
  import { mdiArrowLeft, mdiArrowRight, mdiBackupRestore, mdiHeart, mdiTrashCanOutline } from '@mdi/js';
  import { onMount } from 'svelte';
  import { locale, t } from 'svelte-i18n';
  import { SvelteSet } from 'svelte/reactivity';

  const { random }: { random: boolean } = $props();
  const labels = $derived(photoReviewLabels($locale));
  const categories = Object.keys(photoReviewTags) as PhotoReviewCategory[];
  const filter: SearchFilter = {
    type: { eq: AssetTypeEnum.Image },
    visibility: { in: [AssetVisibility.Timeline, AssetVisibility.Archive] },
    isOffline: { eq: false },
    trashedAt: { eq: null },
  };

  type Decision = { asset: AssetResponseDto; category: PhotoReviewCategory } & (
    { kind: 'trash' } | { kind: 'keep'; removedTags: string[] }
  );

  let history: Decision[] = $state([]);
  let gesture: { id: number; assetId: string; x: number; y: number } | undefined;
  let category: PhotoReviewCategory = $state('blurry');
  let photos: AssetResponseDto[] = $state([]);
  let tags: TagResponseDto[] = $state([]);
  let index = $state(0);
  let loading = $state(true);
  let acting = $state(false);
  const pending = new SvelteSet<string>();
  let backgroundActions = Promise.resolve();
  let loadFailed = $state(false);
  let exhausted = $state(false);
  let loadedPreview = $state<string>();
  let failedPreview = $state<string>();
  let thumbnailFallback = $state<string>();
  let cursor: string | undefined;
  const seen = new SvelteSet<string>();
  const heldKeys = new SvelteSet<string>();

  const current = $derived(photos[index]);
  const categoryHistory = $derived(history.filter((decision) => decision.category === category));
  const kept = $derived(categoryHistory.filter((decision) => decision.kind === 'keep').length);
  const passed = $derived(categoryHistory.length - kept);
  const hasTags = $derived(tags.some((tag) => categories.some((key) => photoReviewTags[key] === tag.value)));
  const owned = (asset: AssetResponseDto) => asset.ownerId === authManager.user.id;
  const tagFor = (key: PhotoReviewCategory) => tags.find((tag) => tag.value === photoReviewTags[key]);
  const button =
    'rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold dark:border-gray-600 disabled:opacity-40';
  const requestOptions = () => ({ signal: AbortSignal.timeout(20_000) });

  function previewUnavailable(assetId: string, thumbnail: boolean) {
    if (current?.id !== assetId) {
      return;
    }
    if (thumbnail) {
      failedPreview = assetId;
    } else {
      thumbnailFallback = assetId;
    }
  }

  $effect(() => {
    const assetId = current?.id;
    if (!assetId || loadedPreview === assetId || failedPreview === assetId) {
      return;
    }
    const thumbnail = thumbnailFallback === assetId;
    const timer = setTimeout(() => previewUnavailable(assetId, thumbnail), 8_000);
    return () => clearTimeout(timer);
  });

  async function loadMore() {
    loading = true;
    loadFailed = false;
    try {
      const tag = tagFor(category);
      if (!random && !tag) {
        exhausted = true;
        return;
      }

      let fresh: AssetResponseDto[] = [];
      if (random && !cursor) {
        const sample = await searchRandom(
          { randomSearchDto: { filter, size: 80, withStacked: true } },
          requestOptions(),
        );
        fresh = sample.filter((item) => owned(item) && !seen.has(item.id));
      }
      while (fresh.length === 0 && !exhausted) {
        const { assets } = await searchAssets(
          {
            metadataSearchDto: {
              filter: tag ? { ...filter, tagIds: { any: [tag.id] }, isFavorite: { eq: false } } : filter,
              size: 100,
              cursor,
              withStacked: true,
            },
          },
          requestOptions(),
        );
        const previousCursor = cursor;
        cursor = assets.nextCursor ?? undefined;
        fresh = assets.items.filter((item) => owned(item) && !seen.has(item.id));
        exhausted = !cursor || cursor === previousCursor;
      }
      if (random) {
        for (let index = fresh.length - 1; index > 0; index--) {
          const other = Math.floor(Math.random() * (index + 1));
          const candidate = fresh[index];
          fresh[index] = fresh[other];
          fresh[other] = candidate;
        }
      }
      for (const item of fresh) {
        seen.add(item.id);
      }
      photos = [...photos, ...fresh];
    } catch (error) {
      loadFailed = true;
      handleError(error, labels.loadError);
    } finally {
      loading = false;
    }
  }

  async function reset() {
    if (acting || pending.size > 0) {
      return;
    }
    index = 0;
    photos = [];
    seen.clear();
    cursor = undefined;
    exhausted = false;
    loading = true;
    loadFailed = false;
    loadedPreview = undefined;
    failedPreview = undefined;
    thumbnailFallback = undefined;
    if (!random) {
      try {
        tags = await getAllTags(requestOptions());
      } catch (error) {
        loadFailed = true;
        loading = false;
        handleError(error, labels.loadError);
        return;
      }
    }
    await loadMore();
  }

  async function next() {
    if (index + 1 >= photos.length && !exhausted) {
      await loadMore();
    }
    if (index + 1 < photos.length) {
      index++;
    } else if (exhausted) {
      index = photos.length;
    }
  }

  async function putBackTags(assetId: string, ids: string[]) {
    for (const id of ids) {
      const results = await tagAssets({ id, bulkIdsDto: { ids: [assetId] } }, requestOptions());
      const result = results.find((result) => result.id === assetId);
      if (!result || (!result.success && result.error !== BulkIdErrorReason.Duplicate)) {
        throw new Error('Could not restore the review tag');
      }
    }
  }

  async function saveDecision(asset: AssetResponseDto, trash: boolean, selectedCategory: PhotoReviewCategory) {
    const removedTags: string[] = [];
    try {
      if (trash) {
        try {
          await deleteAssets({ assetBulkDeleteDto: { ids: [asset.id], force: false } }, requestOptions());
        } catch (error) {
          const detail = await getAssetInfo({ id: asset.id }, requestOptions()).catch(() => undefined);
          if (!detail?.isTrashed) {
            throw error;
          }
        }
        toastManager.primary($t('moved_to_trash'));
      } else if (!random) {
        const detail = await getAssetInfo({ id: asset.id }, requestOptions());
        const originalTags = new Set(detail.tags?.map(({ id }) => id));
        for (const key of categories) {
          const tag = tagFor(key);
          if (!tag || !originalTags.has(tag.id)) {
            continue;
          }
          const results = await untagAssets({ id: tag.id, bulkIdsDto: { ids: [asset.id] } }, requestOptions());
          const result = results.find((result) => result.id === asset.id);
          if (result?.success) {
            removedTags.push(tag.id);
          } else if (result?.error !== BulkIdErrorReason.NotFound) {
            throw new Error('Could not remove the review tag');
          }
        }
      }
      if (!random) {
        history = [
          ...history,
          trash
            ? { asset, category: selectedCategory, kind: 'trash' }
            : { asset, category: selectedCategory, kind: 'keep', removedTags },
        ];
      }
      if ((!random || trash) && !exhausted) {
        // Removing a saved result shifts the remaining rows of this offset-based search.
        cursor = undefined;
      }
    } catch (error) {
      if (removedTags.length > 0) {
        await putBackTags(asset.id, removedTags).catch((restoreError: unknown) =>
          handleError(restoreError, $t('errors.unable_to_restore_assets')),
        );
      }
      photos = [...photos, asset];
      handleError(error, trash ? $t('errors.unable_to_trash_asset') : labels.loadError);
    } finally {
      pending.delete(asset.id);
      if (pending.size === 0 && !current && !loading && !exhausted) {
        void loadMore();
      }
    }
  }

  async function resolve(asset: AssetResponseDto, trash: boolean) {
    if (acting || current?.id !== asset.id || pending.has(asset.id) || !owned(asset)) {
      return;
    }
    if (trash && (!featureFlagsManager.value.trash || loadedPreview !== asset.id || failedPreview === asset.id)) {
      return;
    }
    if (random && trash) {
      acting = true;
      try {
        if (!(await modalManager.showDialog({ prompt: labels.trashPrompt, confirmText: $t('to_trash') }))) {
          return;
        }
      } finally {
        acting = false;
      }
    }

    const selectedCategory = category;
    pending.add(asset.id);
    photos = photos.filter((photo) => photo.id !== asset.id);
    backgroundActions = backgroundActions.then(() => saveDecision(asset, trash, selectedCategory));
  }

  async function undo() {
    const decision = categoryHistory.at(-1);
    if (!decision || acting || loading || pending.size > 0) {
      return;
    }
    acting = true;
    try {
      if (decision.kind === 'trash') {
        await restoreAssets({ bulkIdsDto: { ids: [decision.asset.id] } }, requestOptions());
      } else {
        await putBackTags(decision.asset.id, decision.removedTags);
      }
      const insertAt = Math.min(index, photos.length);
      photos = [
        ...photos.slice(0, insertAt),
        decision.asset,
        ...photos.slice(insertAt).filter((asset) => asset.id !== decision.asset.id),
      ];
      index = insertAt;
      history = history.filter((action) => action !== decision);
    } catch (error) {
      handleError(error, $t('errors.unable_to_restore_assets'));
    } finally {
      acting = false;
    }
  }

  function handleKeydown(event: KeyboardEvent) {
    const target = event.target as HTMLElement | null;
    const key = event.key.toLowerCase();
    if (
      random ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]') ||
      heldKeys.has(key)
    ) {
      return;
    }
    if (key === 'z' && categoryHistory.length > 0) {
      event.preventDefault();
      heldKeys.add(key);
      void undo();
    } else if (current && ['arrowleft', 'arrowright', 'p', 's'].includes(key)) {
      event.preventDefault();
      heldKeys.add(key);
      void resolve(current, ['arrowleft', 'p'].includes(key));
    }
  }

  function handlePointerDown(event: PointerEvent, asset: AssetResponseDto) {
    if (random || acting || !event.isPrimary || event.button !== 0) {
      return;
    }
    gesture = { id: event.pointerId, assetId: asset.id, x: event.clientX, y: event.clientY };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function handlePointerUp(event: PointerEvent, asset: AssetResponseDto) {
    const start = gesture;
    gesture = undefined;
    if (!start || start.id !== event.pointerId || start.assetId !== asset.id) {
      return;
    }
    const distance = event.clientX - start.x;
    if (Math.abs(distance) >= 70 && Math.abs(distance) > Math.abs(event.clientY - start.y)) {
      void resolve(asset, distance < 0);
    }
  }

  onMount(() => void reset());
</script>

<svelte:document onkeydown={handleKeydown} onkeyup={(event) => heldKeys.delete(event.key.toLowerCase())} />
<svelte:window onblur={() => heldKeys.clear()} />

<UserPageLayout title={random ? labels.random : labels.review}>
  <section class={`mx-auto flex w-full flex-col px-4 pb-8 ${random ? 'max-w-4xl gap-4' : 'max-w-3xl gap-3'}`}>
    {#if !random}
      <div class="flex flex-wrap gap-2">
        {#each categories as key (key)}
          <button
            type="button"
            class={button}
            class:bg-primary={category === key}
            class:text-white={category === key}
            aria-pressed={category === key}
            disabled={acting || loading || pending.size > 0}
            onclick={() => {
              category = key;
              void reset();
            }}>{labels[key]}</button
          >
        {/each}
        <button type="button" class={button} disabled={acting || loading || pending.size > 0} onclick={reset}
          >{$t('refresh')}</button
        >
      </div>
      <div
        class="flex items-center justify-between gap-3 rounded-2xl bg-white/75 px-4 py-2 text-sm text-gray-700 shadow-sm backdrop-blur-md dark:bg-black/65 dark:text-gray-200"
      >
        <span aria-live="polite">{$t('smash_or_pass_progress', { values: { kept, passed } })}</span>
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-full px-3 py-1 hover:bg-gray-200 disabled:opacity-40 dark:hover:bg-gray-700"
          disabled={categoryHistory.length === 0 || acting || loading || pending.size > 0}
          onclick={undo}
        >
          <Icon icon={mdiBackupRestore} size="18" />
          {$t('undo')}
        </button>
      </div>
    {/if}

    {#if current}
      {#key current.id}
        <figure
          class={random
            ? 'overflow-hidden rounded-xl border border-gray-200 dark:border-gray-700'
            : 'relative overflow-hidden rounded-3xl bg-black shadow-xl'}
          class:touch-pan-y={!random}
          class:select-none={!random}
          onpointerdown={(event) => handlePointerDown(event, current)}
          onpointerup={(event) => handlePointerUp(event, current)}
          onpointercancel={() => (gesture = undefined)}
        >
          {#if failedPreview === current.id}
            <p class="p-4">{labels.previewError}</p>
          {:else}
            {@const thumbnail = thumbnailFallback === current.id}
            {#key thumbnail}
              <img
                class="max-h-[65dvh] min-h-24 w-full bg-black object-contain"
                src={getAssetMediaUrl({
                  id: current.id,
                  size: thumbnail ? AssetMediaSize.Thumbnail : AssetMediaSize.Preview,
                  cacheKey: current.thumbhash,
                })}
                alt={current.originalFileName}
                draggable={random}
                onload={() => (loadedPreview = current.id)}
                onerror={() => previewUnavailable(current.id, thumbnail)}
              />
            {/key}
          {/if}
          <figcaption
            class={`flex flex-wrap justify-between gap-2 p-3 text-sm ${
              random ? 'text-gray-600 dark:text-gray-300' : 'bg-black/70 text-gray-200'
            }`}
          >
            <span class="break-all">{current.originalFileName}</span>
            <time datetime={current.fileCreatedAt}>{new Date(current.fileCreatedAt).toLocaleDateString()}</time>
          </figcaption>
        </figure>
      {/key}
      {#if random}
        <div class="flex flex-wrap gap-2">
          <button type="button" class={button} disabled={acting || loading || index === 0} onclick={() => index--}>
            {$t('previous')}
          </button>
          <button type="button" class={button} disabled={acting || loading} onclick={next}>{$t('next')}</button>
          {#if featureFlagsManager.value.trash}
            <button
              type="button"
              class={[button, 'text-red-700 dark:text-red-300']}
              disabled={acting || loading || loadedPreview !== current.id || failedPreview === current.id}
              onclick={() => resolve(current, true)}>{$t('to_trash')}</button
            >
          {/if}
        </div>
      {:else}
        <div class="grid grid-cols-2 gap-3">
          <button
            type="button"
            class="flex min-h-16 items-center justify-center gap-2 rounded-2xl bg-red-600 px-2 font-semibold text-white shadow-lg transition hover:bg-red-700 disabled:opacity-50 sm:text-lg"
            disabled={acting ||
              !featureFlagsManager.value.trash ||
              loadedPreview !== current.id ||
              failedPreview === current.id}
            onclick={() => resolve(current, true)}
          >
            <Icon icon={mdiTrashCanOutline} size="24" />
            {$t('to_trash')}
          </button>
          <button
            type="button"
            class="flex min-h-16 items-center justify-center gap-2 rounded-2xl bg-green-700 px-2 font-semibold text-white shadow-lg transition hover:bg-green-800 disabled:opacity-50 sm:text-lg"
            disabled={acting}
            onclick={() => resolve(current, false)}
          >
            <Icon icon={mdiHeart} size="24" />
            {$t('keep')}
          </button>
        </div>
        <div class="hidden justify-between gap-2 rounded-full bg-black/65 px-4 py-2 text-xs text-white md:flex">
          {#if featureFlagsManager.value.trash}
            <span class="inline-flex items-center gap-1"
              ><Icon icon={mdiArrowLeft} size="16" /> {$t('smash_or_pass_left_hint')}</span
            >
          {/if}
          <span class="ml-auto inline-flex items-center gap-1"
            >{$t('smash_or_pass_right_hint')} <Icon icon={mdiArrowRight} size="16" /></span
          >
        </div>
      {/if}
    {:else if !loading && !loadFailed && pending.size === 0}
      <p>{random ? labels.roundDone : hasTags ? labels.empty : labels.unavailable}</p>
      <div class="flex flex-wrap gap-2">
        {#if photos.length > 0}
          <button type="button" class={button} onclick={() => (index = photos.length - 1)}>{$t('previous')}</button>
        {/if}
        {#if random}
          <button type="button" class={button} onclick={reset}>{labels.newRound}</button>
        {/if}
      </div>
    {/if}
    {#if loading}
      <p role="status">{$t('loading')}</p>
    {:else if pending.size > 0 && !current}
      <p role="status">{$t('loading')}</p>
    {:else if loadFailed}
      <button type="button" class={button} onclick={reset}>{$t('retry')}</button>
    {/if}
  </section>
</UserPageLayout>
