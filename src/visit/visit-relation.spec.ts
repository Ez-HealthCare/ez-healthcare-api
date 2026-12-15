import 'reflect-metadata';
import { getMetadataArgsStorage } from 'typeorm';
import { Visit } from './entities/visit.entity';
import { User } from '../database/entities/user.entity';

describe('Visit triage nurse relationship', () => {
  const metadata = getMetadataArgsStorage();

  it('uses the existing nullable nurse column and Neon constraint', () => {
    const columns = metadata.columns.filter(
      (column) => column.target === Visit && column.options.name === 'triage_nurse_id',
    );
    expect(columns).toHaveLength(1);
    expect(columns[0].options.nullable).toBe(true);
    const join = metadata.joinColumns.find(
      (column) => column.target === Visit && column.propertyName === 'triageNurse',
    );
    expect(join?.name).toBe('triage_nurse_id');
    expect(join?.foreignKeyConstraintName).toBe('visits_triage_nurse_id_fkey');
  });

  it('preserves the visit when a staff account is referenced', () => {
    const relation = metadata.relations.find(
      (item) => item.target === Visit && item.propertyName === 'triageNurse',
    );
    expect(relation?.relationType).toBe('many-to-one');
    expect((relation?.type as () => typeof User)()).toBe(User);
    expect(relation?.options.nullable).toBe(true);
    expect(relation?.options.onDelete).toBe('NO ACTION');
    expect(relation?.options.cascade).toBeUndefined();
  });
});
