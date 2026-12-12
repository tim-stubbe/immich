import {
  Column,
  CreateDateColumn,
  Index,
  PrimaryGeneratedColumn,
  Table,
  Timestamp,
  UpdateDateColumn,
  type Generated,
} from '@immich/sql-tools';

@Table({ name: 'category', primaryConstraintName: 'category_pkey' })
@Index({ name: 'category_sortOrder_idx', columns: ['sortOrder'] })
export class CategoryTable {
  @PrimaryGeneratedColumn()
  id!: Generated<string>;

  @Column({ type: 'character varying', length: 100 })
  name!: string;

  @Column({ type: 'character varying', length: 200 })
  query!: string;

  @Column({ type: 'integer', default: 0 })
  sortOrder!: number;

  @Column({ type: 'boolean', default: true })
  enabled!: boolean;

  @Column({ type: 'character varying', length: 100, nullable: true, default: null })
  i18nKey!: string | null;

  @Column({ type: 'integer', nullable: true, default: null })
  count!: number | null;

  @Column({ type: 'uuid', nullable: true, default: null })
  thumbnailAssetId!: string | null;

  @CreateDateColumn()
  createdAt!: Generated<Timestamp>;

  @UpdateDateColumn()
  updatedAt!: Generated<Timestamp>;
}
