<script lang="ts">
  import type { ExploreCategory } from '#lib/queries/category.query.ts';
  import { Route } from '#lib/route.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { AssetMediaSize } from '@immich/sdk';
  import { Modal, ModalBody } from '@immich/ui';
  import { t } from 'svelte-i18n';
  import { goto } from '$app/navigation';

  type Props = {
    categories: ExploreCategory[];
    onClose: () => void;
  };

  let { categories, onClose: onCloseParent }: Props = $props();

  const onCategoryClick = (category: ExploreCategory) => {
    void goto(Route.search({ query: category.query }));
  };
</script>

<Modal title={$t('all_categories')} {onClose} size="medium">
  <ModalBody>
    <div class="grid grid-cols-2 gap-4 md:grid-cols-3">
      {#each categories as category (category.id)}
        <button type="button" class="text-center" onclick={() => onCategoryClick(category)} draggable="false">
          <div class="@container relative overflow-hidden rounded-xl">
            <img
              src={getAssetMediaUrl({ id: category.assetId, size: AssetMediaSize.Thumbnail })}
              alt={$t(category.name)}
              class="aspect-square w-full object-cover"
            />
          </div>
          <p class="mt-2 truncate text-sm font-medium dark:text-white">
            {$t(category.name)}
          </p>
          <p class="text-xs text-immich-gray dark:text-immich-dark-gray">
            {category.count}
            {$t('photos')}
          </p>
        </button>
      {/each}
    </div>
  </ModalBody>
</Modal>