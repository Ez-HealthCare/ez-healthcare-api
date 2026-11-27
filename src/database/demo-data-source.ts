import { DataSource } from 'typeorm';
import { dataSourceOptions } from './data-source';
import { SeedPhase123Demo1792210000000 } from './demo-migrations/1792210000000-SeedPhase123Demo';

export default new DataSource({
  ...dataSourceOptions,
  synchronize: false,
  logging: false,
  migrations: [SeedPhase123Demo1792210000000],
  migrationsTableName: 'phase123_demo_migrations',
  migrationsTransactionMode: 'all',
});
