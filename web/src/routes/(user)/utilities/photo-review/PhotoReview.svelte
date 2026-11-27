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
    searchAssets,
    searchRandom,
    untagAssets,
    type AssetResponseDto,
    type SearchFilter,
    type TagResponseDto,
  } from '@immich/sdk';
  import { modalManager, toastManager } from '@immich/ui';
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

  let category: PhotoReviewCategory = $state('blurry');
  let photos: AssetResponseDto[] = $state([]);
  let tags: TagResponseDto[] = $state([]);
  let index = $state(0);
  let loading = $state(true);
  let acting = $state(false);
  let loadFailed = $state(false);
  let exhausted = $state(false);
  let loadedPreview = $state<string>();
  let failedPreview = $state<string>();
  let cursor: string | undefined;
  const seen = new Set<string>();

  const current = $derived(photos[index]);
  const hasTags = $derived(tags.some((tag) => categories.some((key) => photoReviewTags[key] === tag.value)));
  const owned = (asset: AssetResponseDto) => asset.ownerId === authManager.user.id;
  const tagFor = (key: PhotoReviewCategory) => tags.find((tag) => tag.value === photoReviewTags[key]);
  const button =
    'rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold dark:border-gray-600 disabled:opacity-40';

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
        const sample = await searchRandom({ randomSearchDto: { filter, size: 80, withStacked: true } });
        fresh = sample.filter((item) => owned(item) && !seen.has(item.id));
      }
      while (fresh.length === 0 && !exhausted) {
        const { assets } = await searchAssets({
          metadataSearchDto: {
            filter: tag ? { ...filter, tagIds: { any: [tag.id] }, isFavorite: { eq: false } } : filter,
            size: 100,
            cursor,
            withStacked: true,
          },
        });
        cursor = assets.nextCursor ?? undefined;
        fresh = assets.items.filter((item) => owned(item) && !seen.has(item.id));
        exhausted = !cursor;
      }
      if (random) {
        for (let index = fresh.length - 1; index > 0; index--) {
          const other = Math.floor(Math.random() * (index + 1));
          [fresh[index], fresh[other]] = [fresh[other], fresh[index]];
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
    if (acting) {
      return;
    }
    index = 0;
    photos = [];
    seen.clear();
    cursor = undefined;
    exhausted = false;
    loading = true;
    loadFailed = false;
    if (!random) {
      try {
        tags = await getAllTags();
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

  async function resolve(asset: AssetResponseDto, trash: boolean) {
    if (acting || loading || !owned(asset)) {
      return;
    }
    acting = true;
    try {
      if (trash) {
        if (
          !featureFlagsManager.value.trash ||
          loadedPreview !== asset.id ||
          !(await modalManager.showDialog({ prompt: labels.trashPrompt, confirmText: $t('to_trash') }))
        ) {
          return;
        }
        await deleteAssets({ assetBulkDeleteDto: { ids: [asset.id], force: false } });
        toastManager.primary($t('moved_to_trash'));
      } else {
        for (const key of categories) {
          const tag = tagFor(key);
          if (tag) {
            const results = await untagAssets({ id: tag.id, bulkIdsDto: { ids: [asset.id] } });
            if (
              !results.length ||
              results.some((result) => !result.success && result.error !== BulkIdErrorReason.NotFound)
            ) {
              throw new Error('Could not remove the review tag');
            }
          }
        }
      }
      photos = photos.filter((photo) => photo.id !== asset.id);
      if (index >= photos.length && !exhausted) {
        await loadMore();
      }
    } catch (error) {
      handleError(error, trash ? $t('errors.unable_to_trash_asset') : labels.loadError);
    } finally {
      acting = false;
    }
  }

  onMount(() => void reset());
</script>

<UserPageLayout title={random ? labels.random : labels.review}>
  <section class="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 pb-8">
    {#if !random}
      <p class="text-sm text-gray-600 dark:text-gray-300">{labels.suggestions}</p>
      <div class="flex flex-wrap gap-2">
        {#each categories as key (key)}
          <button
            type="button"
            class={button}
            class:bg-primary={category === key}
            class:text-white={category === key}
            aria-pressed={category === key}
            disabled={acting || loading}
            onclick={() => {
              category = key;
              void reset();
            }}>{labels[key]}</button
          >
        {/each}
        <button type="button" class={button} disabled={acting || loading} onclick={reset}>{$t('refresh')}</button>
      </div>
    {/if}

    {#if current}
      {@const asset = current}
      {#key asset.id}
        <figure class="overflow-hidden rounded-xl border border-gray-200 dark:border-gray-700">
          {#if failedPreview === asset.id}
            <p class="p-4">{labels.previewError}</p>
          {:else}
            <img
              class="max-h-[65dvh] min-h-24 w-full bg-black object-contain"
              src={getAssetMediaUrl({ id: asset.id, size: AssetMediaSize.Preview, cacheKey: asset.thumbhash })}
              alt={asset.originalFileName}
              onload={() => (loadedPreview = asset.id)}
              onerror={() => (failedPreview = asset.id)}
            />
          {/if}
          <figcaption class="flex flex-wrap justify-between gap-2 p-3 text-sm text-gray-600 dark:text-gray-300">
            <span class="break-all">{asset.originalFileName}</span>
            <time datetime={asset.fileCreatedAt}>{new Date(asset.fileCreatedAt).toLocaleDateString()}</time>
          </figcaption>
        </figure>
      {/key}
      <div class="flex flex-wrap gap-2">
        <button type="button" class={button} disabled={acting || loading || index === 0} onclick={() => index--}>
          {$t('previous')}
        </button>
        <button type="button" class={button} disabled={acting || loading} onclick={next}>{$t('next')}</button>
        {#if !random}
          <button type="button" class={button} disabled={acting || loading} onclick={() => resolve(asset, false)}>
            {$t('keep')}
          </button>
        {/if}
        {#if featureFlagsManager.value.trash}
          <button
            type="button"
            class={button + ' text-red-700 dark:text-red-300'}
            disabled={acting || loading || loadedPreview !== asset.id || failedPreview === asset.id}
            onclick={() => resolve(asset, true)}>{$t('to_trash')}</button
          >
        {/if}
      </div>
    {:else if !loading && !loadFailed}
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
    {:else if loadFailed}
      <button type="button" class={button} onclick={reset}>{$t('retry')}</button>
    {/if}
  </section>
</UserPageLayout>
