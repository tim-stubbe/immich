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
}
