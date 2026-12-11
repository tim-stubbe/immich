import { createZodDto } from 'nestjs-zod';
import z from 'zod';
import { Category } from 'src/database.js';

const CategoryResponseSchema = z
  .object({
    id: z.uuidv4().describe('Category ID'),
    name: z.string().describe('Display name'),
    query: z.string().describe('Smart search query (CLIP)'),
    i18nKey: z.string().nullish().describe('Optional i18n key for the display name'),
    sortOrder: z.int().describe('Sort order'),
    enabled: z.boolean().describe('Whether the category is enabled'),
    count: z.int().nullable().describe('Number of matching assets (may be null when unknown)'),
    thumbnailAssetId: z.string().nullish().describe('Asset ID used as the category thumbnail'),
    updatedAt: z.string().nullish().describe('Last update date'),
  })
  .meta({ id: 'CategoryResponseDto' });

export class CategoryResponseDto extends createZodDto(CategoryResponseSchema) {}

export function mapCategory(entity: Category): CategoryResponseDto {
  return {
    id: entity.id,
    name: entity.name,
    query: entity.query,
    i18nKey: entity.i18nKey ?? undefined,
    sortOrder: entity.sortOrder,
    enabled: entity.enabled,
    count: entity.count,
    thumbnailAssetId: entity.thumbnailAssetId ?? undefined,
    updatedAt: entity.updatedAt.toISOString(),
  };
}
