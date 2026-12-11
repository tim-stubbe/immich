import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`CREATE TABLE "category" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "name" character varying(100) NOT NULL,
  "query" character varying(200) NOT NULL,
  "sortOrder" integer NOT NULL DEFAULT 0,
  "enabled" boolean NOT NULL DEFAULT true,
  "i18nKey" character varying(100),
  "count" integer,
  "thumbnailAssetId" uuid,
  "createdAt" timestamp with time zone NOT NULL DEFAULT now(),
  "updatedAt" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "category_pkey" PRIMARY KEY ("id")
);`.execute(db);
  await sql`CREATE INDEX "category_sortOrder_idx" ON "category" ("sortOrder");`.execute(db);

  // Seed the curated smart-search categories.
  await sql`INSERT INTO "category" ("name", "query", "sortOrder", "enabled", "i18nKey") VALUES
    ('Auto', 'car', 1, true, 'explore_category_car'),
    ('Essen', 'food', 2, true, 'explore_category_food'),
    ('Natur', 'nature', 3, true, 'explore_category_nature'),
    ('Tiere', 'animals', 4, true, 'explore_category_animals'),
    ('Menschen', 'people', 5, true, 'explore_category_people'),
    ('Architektur', 'architecture', 6, true, 'explore_category_architecture'),
    ('Sport', 'sport', 7, true, 'explore_category_sport'),
    ('Reisen', 'travel', 8, true, 'explore_category_travel'),
    ('Wasser', 'water', 9, true, 'explore_category_water'),
    ('Himmel', 'sky', 10, true, 'explore_category_sky');`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE "category";`.execute(db);
}