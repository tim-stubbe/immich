import { getAllCategories, type CategoryResponseDto } from '@immich/sdk';
import { queryOptions } from '@tanstack/svelte-query';
import type { Translations } from 'svelte-i18n';

export const getAllCategoriesQuery = () =>
  queryOptions({
    queryKey: ['categories'],
    queryFn: ({ signal }) => getAllCategories({ signal }),
  });

export type ExploreCategory = {
  id: string;
  name: Translations;
  query: string;
  count: number;
  assetId: string;
};

const toExploreCategory = (category: CategoryResponseDto): ExploreCategory | undefined => {
  if (!category.thumbnailAssetId) {
    return undefined;
  }

  return {
    id: category.id,
    name: (category.i18nKey ?? category.name) as Translations,
    query: category.query,
    count: category.count ?? 0,
    assetId: category.thumbnailAssetId,
  };
};

const isDefined = <T>(value: T | undefined): value is T => value !== undefined;

export const getExploreCategoriesQuery = () =>
  queryOptions({
    ...getAllCategoriesQuery(),
    select: (categories): ExploreCategory[] =>
      categories.map((category) => toExploreCategory(category)).filter(isDefined),
  });
