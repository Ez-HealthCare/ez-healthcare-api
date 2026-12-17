import { BadRequestException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { Specialty } from '../database/entities/profile.entity';

export async function validateSpecialty(
  manager: EntityManager,
  required: boolean,
  id?: string | null,
) {
  if (!required) {
    if (id != null) throw new BadRequestException('Chỉ bác sĩ và phòng khám được gán chuyên khoa.');
    return null;
  }
  if (!id || !(await manager.existsBy(Specialty, { id, isActive: true })))
    throw new BadRequestException('Vui lòng chọn chuyên khoa đang hoạt động.');
  return id;
}
