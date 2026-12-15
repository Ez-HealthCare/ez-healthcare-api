import { parseQueuePriorityConfig } from '../common/queue-priority-config';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { SystemConfig } from './entities/system-config.entity';
import { UpdateSystemConfigDto } from './dto/update-system-config.dto';
import { AuditService } from '../common/audit.service';
import { Role } from '../user/enums/role.enum';

export function validateSystemConfigValue(key: string, value: string): void {
  if (typeof value !== 'string' || !value.trim())
    throw new BadRequestException('Giá trị cấu hình không được để trống.');
  if (key !== 'BR-QUEUE-PRIORITY') return;
  try {
    parseQueuePriorityConfig(value);
  } catch {
    throw new BadRequestException('Cấu hình JSON hoặc giá trị trọng số không hợp lệ.');
  }
}

export async function updateSystemConfig(
  manager: EntityManager,
  key: string,
  dto: UpdateSystemConfigDto,
  actor: { id: string; role: Role },
  audit: AuditService,
) {
  const repository = manager.getRepository(SystemConfig);
  const config = await repository.findOne({
    where: { configKey: key },
    lock: { mode: 'pessimistic_write' },
  });
  if (!config) throw new NotFoundException('Không tìm thấy cấu hình hệ thống.');
  if (dto.expectedVersion !== undefined && dto.expectedVersion !== config.version)
    throw new ConflictException('Cấu hình đã được thay đổi. Vui lòng tải lại trước khi lưu.');
  if (!Number.isInteger(config.version) || config.version < 1 || config.version >= 2147483647)
    throw new ConflictException('Phiên bản cấu hình không hợp lệ hoặc đã đạt giới hạn.');
  validateSystemConfigValue(key, dto.configValue);
  config.configValue = dto.configValue;
  if (dto.description !== undefined) config.description = dto.description;
  config.version += 1;
  const saved = await repository.save(config);
  await audit.log(
    {
      action: 'UPDATE_SYSTEM_CONFIG',
      actorId: actor.id,
      actorRole: actor.role,
      targetEntityType: 'SystemConfig',
      targetEntityId: config.id,
      metadata: { configKey: key, version: config.version },
    },
    manager,
  );
  return saved;
}
