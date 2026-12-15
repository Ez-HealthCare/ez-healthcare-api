import 'reflect-metadata';
import { it, expect } from '@jest/globals';
import { DataSource } from 'typeorm';
import { AuthSession } from './entities/auth-session.entity';
import { User } from '../database/entities/user.entity';

it('matches the validated Neon FK without creating a second userId column', async () => {
  const source = new DataSource({
    type: 'postgres',
    database: 'metadata_only',
    entities: [AuthSession, User],
    synchronize: false,
  });
  await (source as unknown as { buildMetadatas(): Promise<void> }).buildMetadatas();
  const metadata = source.getMetadata(AuthSession);
  expect(metadata.columns.filter((column) => column.databaseName === 'userId')).toHaveLength(1);
  const fk = metadata.foreignKeys.find((key) => key.name === 'auth_sessions_userId_fkey');
  expect(fk).toBeDefined();
  expect(fk?.columnNames).toEqual(['userId']);
  expect(fk?.referencedTablePath).toBe('users');
  expect(fk?.referencedColumnNames).toEqual(['id']);
  expect(fk?.onDelete).toBe('CASCADE');
  expect(metadata.relations.find((relation) => relation.propertyName === 'user')?.isNullable).toBe(
    false,
  );
});
