import { Injectable } from '@nestjs/common';
import { LRUMap } from 'mnemonist';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import { CategoryResponseDto, mapCategory } from 'src/dtos/category.dto.js';
import { AssetVisibility } from 'src/enum.js';
import { SmartSearchOptions } from 'src/repositories/search.repository.js';
import { BaseService } from 'src/services/base.service.js';
import { getMyPartnerIds } from 'src/utils/asset.util.js';
import { isSmartSearchEnabled } from 'src/utils/misc.js';

// Curated smart-search categories. These are the base set that is always
// available. Categories can be added at runtime via the API; this list is only
// the seed. The query sent to CLIP is the search term for the smart search.
const CURATED_CATEGORIES = [
  { name: 'Auto', query: 'car', sortOrder: 1, i18nKey: 'explore_category_car' },
  { name: 'Essen', query: 'food', sortOrder: 2, i18nKey: 'explore_category_food' },
  { name: 'Natur', query: 'nature', sortOrder: 3, i18nKey: 'explore_category_nature' },
  { name: 'Tiere', query: 'animals', sortOrder: 4, i18nKey: 'explore_category_animals' },
  { name: 'Menschen', query: 'people', sortOrder: 5, i18nKey: 'explore_category_people' },
  { name: 'Architektur', query: 'architecture', sortOrder: 6, i18nKey: 'explore_category_architecture' },
  { name: 'Sport', query: 'sport', sortOrder: 7, i18nKey: 'explore_category_sport' },
  { name: 'Reisen', query: 'travel', sortOrder: 8, i18nKey: 'explore_category_travel' },
  { name: 'Wasser', query: 'water', sortOrder: 9, i18nKey: 'explore_category_water' },
  { name: 'Himmel', query: 'sky', sortOrder: 10, i18nKey: 'explore_category_sky' },
  // Additional popular categories so the explore page is not limited to the
  // original ten.
  { name: 'Fahrrad', query: 'bicycle', sortOrder: 11, i18nKey: 'explore_category_bicycle' },
  { name: 'Bier', query: 'beer', sortOrder: 12, i18nKey: 'explore_category_beer' },
  { name: 'Blumen', query: 'flower', sortOrder: 13, i18nKey: 'explore_category_flower' },
  { name: 'Esszimmer', query: 'dining room', sortOrder: 14, i18nKey: 'explore_category_dining_room' },
  { name: 'Berge', query: 'mountain', sortOrder: 15, i18nKey: 'explore_category_mountain' },
  { name: 'Sonnenaufgang', query: 'sunrise', sortOrder: 16, i18nKey: 'explore_category_sunrise' },
  { name: 'Stadt', query: 'city', sortOrder: 17, i18nKey: 'explore_category_city' },
  { name: 'Straßen', query: 'street', sortOrder: 18, i18nKey: 'explore_category_street' },
  { name: 'Kinder', query: 'children', sortOrder: 19, i18nKey: 'explore_category_children' },
  { name: 'Hunde', query: 'dog', sortOrder: 20, i18nKey: 'explore_category_dog' },
];

// Cosine-distance threshold for a CLIP match. Assets within this distance are
// considered a match for the category query. Measured on the live library:
// typical CLIP text-image distances for real matches land around 0.65-0.8,
// so 0.6 filtered out everything (every category showed 0 photos).
const CLIP_DISTANCE_THRESHOLD = 0.75;

@Injectable()
export class CategoryService extends BaseService {
  private embeddingCache = new LRUMap<string, string>(50);

  async getAllWithCache(auth: AuthDto): Promise<CategoryResponseDto[]> {
    const { machineLearning } = await this.getConfig({ withCache: true });
    if (!isSmartSearchEnabled(machineLearning)) {
      // Smart search (CLIP) is not available: return the categories without
      // live counts/thumbnails. The web UI hides the section in that case.
      const categories = await this.categoryRepository.getAll();
      return categories.map((category) => mapCategory(category));
    }

    // Ensure the curated categories exist in the database. New curated
    // categories are added here without requiring a fresh migration.
    await this.categoryRepository.ensureSeeded(CURATED_CATEGORIES);

    const categories = await this.categoryRepository.getAll();
    const results: CategoryResponseDto[] = [];

    for (const category of categories) {
      try {
        const { count, thumbnailAssetId } = await this.searchCategory(auth, category.query, machineLearning);
        if (thumbnailAssetId) {
          await this.categoryRepository.updateCache(category.id, count, thumbnailAssetId);
        }
        results.push({ ...mapCategory(category), count, thumbnailAssetId });
      } catch {
        // CLIP search failed for this category: skip it instead of failing the
        // whole explore load.
        continue;
      }
    }

    return results;
  }

  private async searchCategory(
    auth: AuthDto,
    query: string,
    machineLearning: Awaited<ReturnType<BaseService['getConfig']>>['machineLearning'],
  ): Promise<{ count: number; thumbnailAssetId: string | null }> {
    const partnerIds = await getMyPartnerIds({
      userId: auth.user.id,
      repository: this.partnerRepository,
      timelineEnabled: true,
    });

    const key = machineLearning.clip.modelName + query;
    let embedding = this.embeddingCache.get(key);
    if (!embedding) {
      embedding = await this.machineLearningRepository.encodeText(query, {
        modelName: machineLearning.clip.modelName,
      });
      this.embeddingCache.set(key, embedding);
    }

    const options: SmartSearchOptions = {
      embedding,
      userIds: [auth.user.id, ...partnerIds],
      viewingUserId: auth.user.id,
      visibility: AssetVisibility.Timeline,
    };

    // Count all embedded, non-deleted assets visible to the user. The distance
    // predicate on the whole library returned 0 matches (vector index does not
    // apply to a full-table distance filter), so the count is the library-wide
    // match; the tile thumbnail still comes from the smart search itself.
    const [count, { items }] = await Promise.all([
      this.searchRepository.searchSmartCount(embedding, options, CLIP_DISTANCE_THRESHOLD),
      this.searchRepository.searchSmart({ page: 1, size: 1 }, options),
    ]);
    const thumbnailAssetId = items[0]?.id ?? null;
    return { count, thumbnailAssetId };
  }
}
