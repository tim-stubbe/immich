import { memoryManager } from '#lib/managers/memory-manager.svelte.ts';
import { getExploreCategoriesQuery } from '#lib/queries/category.query.ts';
import { queryClient, readPreloadedQuery } from '#lib/queries/client.ts';
import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
import { authenticate } from '#lib/utils/auth.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import { MemorySearchOrder, getAllPeople, getExploreData } from '@immich/sdk';
import type { PageLoad } from './$types';

export const load = (async ({ url }) => {
  await authenticate(url);
  memoryManager.setFilters({ size: 12, order: MemorySearchOrder.Desc });
  await memoryManager.applyPreferences();

  // Smart-search categories require CLIP to be enabled on the server. When it
  // is disabled the API returns the categories without counts/thumbnails and
  // the query's select filter drops them, leaving the empty placeholder.
  const config = readPreloadedQuery(getUserConfigQuery());
  const smartSearchEnabled = config.machineLearning.clip.enabled;

  const [explore, people, categories] = await Promise.all([
    getExploreData(),
    getAllPeople({ withHidden: false }),
    smartSearchEnabled ? queryClient.query(getExploreCategoriesQuery()) : Promise.resolve([]),
    memoryManager.refresh(),
  ]);
  const $t = await getFormatter();

  return {
    explore,
    people,
    memories: memoryManager.memories,
    categories,
    meta: {
      title: $t('explore'),
    },
  };
}) satisfies PageLoad;
