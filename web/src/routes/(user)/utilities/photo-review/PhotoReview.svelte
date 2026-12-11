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

  const { random }: { random: boolean } = $props();
  const labels = $derived(photoReviewLabels($locale));
  const categories = Object.keys(photoReviewTags) as PhotoReviewCategory[];
  const filter: SearchFilter = {
    type: { eq: AssetTypeEnum.Image },
    visibility: { in: [AssetVisibility.Timeline, AssetVisibility.Archive] },
    isOffline: { eq: false },
    trashedAt: { eq: null },
  };

  type DeleteState = 'queued' | 'deleting' | 'deleted' | 'cancelled' | 'failed';
  type KeepDecision = {
    kind: 'keep';
    asset: AssetResponseDto;
    category: PhotoReviewCategory;
    removedTags: string[];
  };
  type TrashDecision = {
    kind: 'trash';
    asset: AssetResponseDto;
    category: PhotoReviewCategory;
    removedTags: [];
    deleteState?: DeleteState;
    deletionPromise?: Promise<void>;
  };
  type Decision = KeepDecision | TrashDecision;

  const batchSize = 100;
  const queueSize = 20;
  let queue = $state<AssetResponseDto[]>([]);
  let history = $state<Decision[]>([]);
  let category: PhotoReviewCategory = $state('blurry');
  let tags: TagResponseDto[] = $state([]);
  let loading = $state(true);
  let acting = $state(false);
  let loadFailed = $state(false);
  let exhausted = $state(false);
  let loadedPreview = $state<string>();
  let failedPreview = $state<string>();
  let thumbnailFallback = $state<string>();
  let pendingCount = $state(0);
  let gesture: { id: number; assetId: string; x: number; y: number } | undefined;
  let cursor: string | undefined;
  let deleteTimer: ReturnType<typeof setTimeout> | undefined;
  // Decisions are plain objects that are mutated in place. They are compared by asset id so the
  // Svelte state proxies around the history entries cannot break the identity checks.
  const deleteQueue: TrashDecision[] = [];
  const seen = new Set<string>();
  const heldKeys = new Set<string>();
  const current = $derived(queue[0]);

  const categoryHistory = $derived(history.filter((decision) => decision.category === category));
  const kept = $derived(categoryHistory.filter((decision) => decision.kind === 'keep').length);
  const passed = $derived(categoryHistory.length - kept);
  const hasTags = $derived(tags.some((tag) => categories.some((key) => photoReviewTags[key] === tag.value)));
  const previewReady = $derived(
    !!current && loadedPreview === current.id && failedPreview !== current.id && thumbnailFallback !== current.id,
  );
  const trashingAllowed = $derived(featureFlagsManager.value.trash && previewReady);
  const decisionsPending = $derived(pendingCount > 0);
  const owned = (asset: AssetResponseDto) => asset.ownerId === authManager.user.id;
  const tagFor = (key: PhotoReviewCategory) => tags.find((tag) => tag.value === photoReviewTags[key]);
  const button =
    'rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold dark:border-gray-600 disabled:opacity-40';
  const requestOptions = () => ({ signal: AbortSignal.timeout(20_000) });

  const shuffle = (items: AssetResponseDto[]) => {
    for (let index = items.length - 1; index > 0; index--) {
      const other = Math.floor(Math.random() * (index + 1));
      [items[index], items[other]] = [items[other], items[index]];
    }
    return items;
  };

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

  // Warm up the preview of the next photo so it is ready when a decision advances the queue.
  $effect(() => {
    const nextAsset = queue[1];
    if (typeof window !== 'undefined' && nextAsset) {
      const image = new Image();
      image.src = getAssetMediaUrl({ id: nextAsset.id, size: AssetMediaSize.Preview, cacheKey: nextAsset.thumbhash });
    }
  });

  async function loadBatch() {
    if (loading || exhausted) {
      return;
    }
    loading = true;
    loadFailed = false;
    try {
      const tag = random ? undefined : tagFor(category);
      while (queue.length < queueSize && !exhausted) {
        let fresh: AssetResponseDto[] = [];
        if (random && !cursor) {
          const sample = await searchRandom(
            { randomSearchDto: { filter, size: batchSize, withStacked: true } },
            requestOptions(),
          );
          fresh = sample.filter((item) => owned(item) && !seen.has(item.id));
          exhausted = true;
        } else {
          const { assets } = await searchAssets(
            {
              metadataSearchDto: {
                filter: tag ? { ...filter, tagIds: { any: [tag.id] }, isFavorite: { eq: false } } : filter,
                size: batchSize,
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
        for (const item of fresh) {
          seen.add(item.id);
        }
        queue = [...queue, ...(random ? shuffle(fresh) : fresh)];
      }
    } catch (error) {
      loadFailed = true;
      handleError(error, labels.loadError);
    } finally {
      loading = false;
    }
  }

  async function reset() {
    if (acting || decisionsPending) {
      return;
    }
    queue = [];
    history = [];
    seen.clear();
    cursor = undefined;
    exhausted = false;
    loading = false;
    loadFailed = false;
    loadedPreview = undefined;
    failedPreview = undefined;
    thumbnailFallback = undefined;
    if (!random) {
      try {
        tags = await getAllTags(requestOptions());
      } catch (error) {
        loadFailed = true;
        handleError(error, labels.loadError);
        return;
      }
    }
    await loadBatch();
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

  async function trashAsset(assetId: string) {
    try {
      await deleteAssets({ assetBulkDeleteDto: { ids: [assetId], force: false } }, requestOptions());
    } catch (error) {
      // A rejected delete may still have moved the asset to trash; verify before reporting it.
      const detail = await getAssetInfo({ id: assetId }, requestOptions()).catch(() => undefined);
      if (!detail?.isTrashed) {
        throw error;
      }
    }
  }

  // Decision flow taken over from smash or pass: the queue advances synchronously, so the next
  // photo is on screen right after a decision. The server-side cleanup (trashing or removing the
  // review tags) runs in the background and only re-queues the photo when it fails.
  function finishDecision(
    asset: AssetResponseDto,
    trash: boolean,
    selectedCategory: PhotoReviewCategory,
  ): TrashDecision | KeepDecision {
    const decision: Decision = trash
      ? { asset, category: selectedCategory, kind: 'trash', removedTags: [] }
      : { asset, category: selectedCategory, kind: 'keep', removedTags: [] };
    history = [...history, decision];
    queue = queue.slice(1);
    if (decision.kind === 'trash') {
      queueDelete(decision);
    } else {
      pendingCount++;
      void saveKeepDecision(decision);
    }
    void loadBatch();
    return decision;
  }

  async function saveKeepDecision(decision: KeepDecision) {
    const { asset } = decision;
    const removedTags: string[] = [];
    try {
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
      decision.removedTags = removedTags;
    } catch (error) {
      if (removedTags.length > 0) {
        await putBackTags(asset.id, removedTags).catch((restoreError: unknown) =>
          handleError(restoreError, $t('errors.unable_to_restore_assets')),
        );
      }
      if (history.some((item) => item.asset.id === asset.id)) {
        history = history.filter((item) => item.asset.id !== asset.id);
        queue = [asset, ...queue.filter((queued) => queued.id !== asset.id)];
      }
      handleError(error, labels.loadError);
    } finally {
      pendingCount--;
    }
  }

  async function flushDeleteQueue() {
    deleteTimer = undefined;
    const batch = deleteQueue.splice(0, 10).filter((decision) => decision.deleteState === 'queued');
    if (batch.length === 0) {
      return;
    }

    for (const decision of batch) {
      decision.deleteState = 'deleting';
      pendingCount++;
    }

    const completion = (async () => {
      try {
        for (const decision of batch) {
          await trashAsset(decision.asset.id);
        }
        for (const decision of batch) {
          decision.deleteState = 'deleted';
        }
        toastManager.primary($t('moved_to_trash'));
      } catch (error) {
        for (const decision of batch) {
          decision.deleteState = 'failed';
          if (history.some((item) => item.asset.id === decision.asset.id)) {
            history = history.filter((item) => item.asset.id !== decision.asset.id);
            queue = [decision.asset, ...queue.filter((asset) => asset.id !== decision.asset.id)];
          }
        }
        handleError(error, $t('errors.unable_to_trash_asset'));
      } finally {
        pendingCount -= batch.length;
        if (deleteQueue.some((decision) => decision.deleteState === 'queued')) {
          deleteTimer = setTimeout(() => void flushDeleteQueue(), 100);
        }
      }
    })();

    for (const decision of batch) {
      decision.deletionPromise = completion;
    }
    await completion;
  }

  function queueDelete(decision: TrashDecision) {
    decision.deleteState = 'queued';
    deleteQueue.push(decision);
    if (!deleteTimer) {
      deleteTimer = setTimeout(() => void flushDeleteQueue(), 250);
    }
  }

  async function undo(decision = categoryHistory.at(-1)) {
    if (!decision || acting || loading) {
      return;
    }
    acting = true;
    try {
      if (decision.kind === 'trash') {
        if (decision.deleteState === 'queued') {
          decision.deleteState = 'cancelled';
          const index = deleteQueue.indexOf(decision);
          if (index >= 0) {
            deleteQueue.splice(index, 1);
          }
          // The cancelled deletion was the last one: no flush should fire afterwards.
          if (deleteQueue.length === 0 && deleteTimer) {
            clearTimeout(deleteTimer);
            deleteTimer = undefined;
          }
        } else if (decision.deleteState === 'deleting') {
          await decision.deletionPromise;
          // The flush reassigns the state after awaiting; TS still narrows to 'deleting'.
          if ((decision.deleteState as DeleteState) === 'deleted') {
            await restoreAssets({ bulkIdsDto: { ids: [decision.asset.id] } }, requestOptions());
          }
        } else if (decision.deleteState === 'deleted') {
          await restoreAssets({ bulkIdsDto: { ids: [decision.asset.id] } }, requestOptions());
        }
      } else if (decision.removedTags.length > 0) {
        await putBackTags(decision.asset.id, decision.removedTags);
      }
      history = history.filter((item) => item.asset.id !== decision.asset.id);
      queue = [decision.asset, ...queue.filter((asset) => asset.id !== decision.asset.id)];
    } catch (error) {
      handleError(error, $t('errors.unable_to_restore_assets'));
    } finally {
      acting = false;
    }
  }

  async function resolve(asset: AssetResponseDto, trash: boolean) {
    if (acting || loading || current?.id !== asset.id || !owned(asset)) {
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
    const decision = finishDecision(asset, trash, category);
    if (trash && !random && decision.kind === 'trash') {
      toastManager.primary(
        {
          description: $t('smash_or_pass_moved_to_trash'),
          button: { label: $t('undo'), color: 'secondary', onclick: () => undo(decision) },
        },
        { timeout: 8000 },
      );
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
            disabled={acting || loading || decisionsPending}
            onclick={() => {
              category = key;
              void reset();
            }}>{labels[key]}</button
          >
        {/each}
        <button type="button" class={button} disabled={acting || loading || decisionsPending} onclick={reset}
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
          disabled={categoryHistory.length === 0 || acting || loading || decisionsPending}
          onclick={() => undo()}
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
          {#if featureFlagsManager.value.trash}
            <button
              type="button"
              class={[button, 'text-red-700 dark:text-red-300']}
              disabled={acting || loading || !trashingAllowed}
              onclick={() => resolve(current, true)}>{$t('to_trash')}</button
            >
          {/if}
          <button type="button" class={button} disabled={acting || loading} onclick={() => resolve(current, false)}
            >{$t('keep')}</button
          >
        </div>
      {:else}
        <div class="grid grid-cols-2 gap-3">
          <button
            type="button"
            class="flex min-h-16 items-center justify-center gap-2 rounded-2xl bg-red-600 px-2 font-semibold text-white shadow-lg transition hover:bg-red-700 active:scale-95 disabled:opacity-50 sm:text-lg"
            disabled={acting || !trashingAllowed}
            onclick={() => resolve(current, true)}
          >
            <Icon icon={mdiTrashCanOutline} size="24" />
            {$t('to_trash')}
          </button>
          <button
            type="button"
            class="flex min-h-16 items-center justify-center gap-2 rounded-2xl bg-green-600 px-2 font-semibold text-white shadow-lg transition hover:bg-green-700 active:scale-95 disabled:opacity-50 sm:text-lg"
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
    {:else if !loading && !loadFailed && !decisionsPending}
      <p>{random ? labels.roundDone : hasTags ? labels.empty : labels.unavailable}</p>
      {#if random}
        <div class="flex flex-wrap gap-2">
          <button type="button" class={button} onclick={reset}>{labels.newRound}</button>
        </div>
      {/if}
    {/if}
    {#if loading}
      <p role="status">{$t('loading')}</p>
    {:else if decisionsPending && !current}
      <p role="status">{$t('loading')}</p>
    {:else if loadFailed}
      <button type="button" class={button} onclick={reset}>{$t('retry')}</button>
    {/if}
  </section>
</UserPageLayout>
