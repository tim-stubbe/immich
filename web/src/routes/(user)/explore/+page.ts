import { memoryManager } from '#lib/managers/memory-manager.svelte.ts';
import { authenticate } from '#lib/utils/auth.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import {
  AssetVisibility,
  MemorySearchOrder,
  getAllPeople,
  getAllTags,
  getExploreData,
  searchAssets,
} from '@immich/sdk';
import type { PageLoad } from './$types';

export interface CategorySuggestion {
  id: string;
  name: string;
  count: number;
  assetId: string;
}

const MAX_EVALUATED_TAGS = 24;
const MAX_CATEGORIES = 10;

const loadCategories = async () => {
  const tags = await getAllTags();
  const evaluated = tags.slice(0, MAX_EVALUATED_TAGS);

  const stats = await Promise.all(
    evaluated.map(async (tag) => {
      try {
        const { assets } = await searchAssets({
          metadataSearchDto: {
            tagIds: [tag.id],
            visibility: AssetVisibility.Timeline,
            page: 1,
            size: 1,
          },
        });
        const thumbnailAssetId = assets.items[0]?.id;
        if (!thumbnailAssetId) {
          return undefined;
        }
        return { id: tag.id, name: tag.name, count: assets.total, assetId: thumbnailAssetId };
      } catch {
        return undefined;
      }
    }),
  );

  const categories = stats
    .filter((category) => category !== undefined)
    .sort((a, b) => b.count - a.count)
    .slice(0, MAX_CATEGORIES);

  return { categories, hasTags: tags.length > 0 };
};

export const load = (async ({ url }) => {
  await authenticate(url);
  memoryManager.setFilters({ size: 12, order: MemorySearchOrder.Desc });
  await memoryManager.applyPreferences();

  const [explore, people, categoryData] = await Promise.all([
    getExploreData(),
    getAllPeople({ withHidden: false }),
    loadCategories(),
    memoryManager.refresh(),
  ]);
  const $t = await getFormatter();

  return {
    explore,
    people,
    memories: memoryManager.memories,
    categories: categoryData.categories as CategorySuggestion[],
    hasTags: categoryData.hasTags,
    meta: {
      title: $t('explore'),
    },
  };
}) satisfies PageLoad;
