import { Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { DB } from 'src/schema/index.js';

@Injectable()
export class CategoryRepository {
  constructor(@InjectKysely() private db: Kysely<DB>) {}

  getAll() {
    return this.db.selectFrom('category').selectAll().where('enabled', '=', true).orderBy('sortOrder', 'asc').execute();
  }

  updateCache(id: string, count: number, thumbnailAssetId: string) {
    return this.db
      .updateTable('category')
      .set({ count, thumbnailAssetId, updatedAt: new Date() })
      .where('id', '=', id)
      .executeTakeFirst();
  }

  async ensureSeeded(
    curated: { name: string; query: string; sortOrder: number; i18nKey?: string }[],
  ) {
    const existing = await this.db.selectFrom('category').select('query').execute();
    const existingQueries = new Set(existing.map((row) => row.query.toLowerCase()));
    const missing = curated.filter((cat) => !existingQueries.has(cat.query.toLowerCase()));
    if (missing.length === 0) {
      return;
    }
    await this.db
      .insertInto('category')
      .values(
        missing.map((cat) => ({
          name: cat.name,
          query: cat.query,
          sortOrder: cat.sortOrder,
          enabled: true,
          i18nKey: cat.i18nKey ?? null,
        })),
      )
      .execute();
  }
}
