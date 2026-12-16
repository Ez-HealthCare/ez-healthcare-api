import type { EntityManager } from 'typeorm';
import { Role } from '../user/enums/role.enum';
import { User } from './entities/user.entity';

// The deferred ownership constraint checks both inserts at transaction commit.
export async function insertAccount(
  manager: EntityManager,
  fields: Partial<User> & { role: Role },
) {
  const users = manager.getRepository(User);
  const user = await users.save(users.create(fields));
  user.role = fields.role;
  if (fields.role === Role.PATIENT) {
    await manager.query('INSERT INTO patients(user_id) VALUES ($1)', [user.id]);
  } else {
    const [profile] = await manager.query(
      'INSERT INTO staff(user_id,role,specialty_id) VALUES ($1,$2,$3) RETURNING staff_code',
      [user.id, fields.role, fields.specialtyId ?? null],
    );
    user.staffCode = profile.staff_code;
    user.specialtyId = fields.specialtyId ?? null;
  }
  return user;
}
