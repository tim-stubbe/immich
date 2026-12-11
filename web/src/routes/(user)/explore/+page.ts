import { memoryManager } from '#lib/managers/memory-manager.svelte.ts';
import { readPreloadedQuery } from '#lib/queries/client.ts';
import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
import { lang } from '#lib/stores/preferences.store.ts';
import { authenticate } from '#lib/utils/auth.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import {
  AssetVisibility,
  MemorySearchOrder,
  getAllPeople,
  getExploreData,
  searchSmart,
} from '@immich/sdk';
import { get } from 'svelte/store';
import type { PageLoad } from './$types';

export interface CategorySuggestion {
  id: string;
  name: string;
  query: string;
  count: number;
  assetId: string;
}

// Smart-search (CLIP) based category queries. These are semantic themes that
// Immich's smart search can resolve against the CLIP embeddings of the library,
// instead of user-defined tags (which produce noise like person names or
// unrelated tag values). Each entry maps a display i18n key to the natural
// language query used by /search/smart (English queries work best with CLIP).
const CATEGORY_QUERIES: { key: string; query: string }[] = [
  { key: 'explore_category_car', query: 'car' },
  { key: 'explore_category_food', query: 'food' },
  { key: 'explore_category_nature', query: 'nature' },
  { key: 'explore_category_animals', query: 'animals' },
  { key: 'explore_category_people', query: 'people' },
  { key: 'explore_category_architecture', query: 'architecture' },
  { key: 'explore_category_sport', query: 'sport' },
  { key: 'explore_category_travel', query: 'travel' },
  { key: 'explore_category_water', query: 'water' },
  { key: 'explore_category_sky', query: 'sky' },
];

const MAX_CATEGORIES = CATEGORY_QUERIES.length;
const CATEGORY_REQUEST_CONCURRENCY = 3;
const CATEGORY_RESULT_SIZE = 100;

const loadCategory = async (key: string, query: string, language: string) => {
  try {
    const { assets } = await searchSmart({
      smartSearchDto: {
        query,
        language,
        visibility: AssetVisibility.Timeline,
        page: 1,
        size: CATEGORY_RESULT_SIZE,
      },
    });

    const thumbnailAssetId = assets.items[0]?.id;
    if (!thumbnailAssetId) {
      return undefined;
    }

    // /search/smart does not return a real total (mapResponse reports the page
    // size), so we use the number of returned assets as a count. This is a lower
    // bound but sufficient for category tiles; categories with more photos than
    // CATEGORY_RESULT_SIZE still show a meaningful tile.
    return { id: key, name: key, query, count: assets.items.length, assetId: thumbnailAssetId };
  } catch {
    return undefined;
  }
};

// Limit concurrent requests so loading the explore page does not flood the server.
const loadCategories = async (language: string) => {
  const stats: (CategorySuggestion | undefined)[] = [];

  for (let start = 0; start < CATEGORY_QUERIES.length; start += CATEGORY_REQUEST_CONCURRENCY) {
    const batch = CATEGORY_QUERIES.slice(start, start + CATEGORY_REQUEST_CONCURRENCY);
    const batchStats = await Promise.all(batch.map(({ key, query }) => loadCategory(key, query, language)));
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

  // Smart-search categories require CLIP to be enabled on the server.
  const config = readPreloadedQuery(getUserConfigQuery());
  const smartSearchEnabled = config.machineLearning.clip.enabled;
  const language = get(lang);

  const [explore, people, categoryData] = await Promise.all([
    getExploreData(),
    getAllPeople({ withHidden: false }),
    smartSearchEnabled ? loadCategories(language) : Promise.resolve({ categories: [] as CategorySuggestion[] }),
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