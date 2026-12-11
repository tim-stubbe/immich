import { memoryManager } from '#lib/managers/memory-manager.svelte.ts';
import { authenticate } from '#lib/utils/auth.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import {
  AssetVisibility,
  MemorySearchOrder,
  getAllPeople,
  getAllTags,
  getExploreData,
  searchAssetStatistics,
  searchAssets,
} from '@immich/sdk';
import type { PageLoad } from './$types';

export interface CategorySuggestion {
  id: string;
  name: string;
  count: number;
  assetId: string;
}

const MAX_EVALUATED_TAGS = 16;
const MAX_CATEGORIES = 10;
const CATEGORY_REQUEST_CONCURRENCY = 3;

const loadTagStats = async (tagId: string, tagName: string) => {
  try {
    const [{ total }, thumbnails] = await Promise.all([
      searchAssetStatistics({ statisticsSearchDto: { tagIds: [tagId], visibility: AssetVisibility.Timeline } }),
      searchAssets({
        metadataSearchDto: {
          tagIds: [tagId],
          visibility: AssetVisibility.Timeline,
          page: 1,
          size: 1,
        },
      }),
    ]);
    const thumbnailAssetId = thumbnails.assets.items[0]?.id;
    if (!thumbnailAssetId) {
      return undefined;
    }
    return { id: tagId, name: tagName, count: total, assetId: thumbnailAssetId };
  } catch {
    return undefined;
  }
};

// Limit concurrent requests so loading the explore page does not flood the server.
const loadCategories = async () => {
  const tags = await getAllTags();
  const evaluated = tags.slice(0, MAX_EVALUATED_TAGS);
  const stats: (CategorySuggestion | undefined)[] = [];

  for (let start = 0; start < evaluated.length; start += CATEGORY_REQUEST_CONCURRENCY) {
    const batch = evaluated.slice(start, start + CATEGORY_REQUEST_CONCURRENCY);
    const batchStats = await Promise.all(batch.map((tag) => loadTagStats(tag.id, tag.name)));
    stats.push(...batchStats);
  }

  const categories = stats
    .filter((category) => category !== undefined)
    .sort((a, b) => b.count - a.count)
    .slice(0, MAX_CATEGORIES);

  return { categories };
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
    meta: {
      title: $t('explore'),
    },
  };
}) satisfies PageLoad;
