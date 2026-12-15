import { Check, Column, Entity } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';

@Entity('system_configs')
@Check(
  'ck_system_config_key_present',
  `length(btrim("configKey")) > 0 AND "configKey" = btrim("configKey")`,
)
@Check('ck_system_config_value_present', `length(btrim("configValue")) > 0`)
@Check('ck_system_config_version_positive', `version > 0`)
export class SystemConfig extends BaseEntity {
  @Column({ type: 'varchar', length: 100, unique: true })
  configKey: string;

  @Column({ type: 'text' })
  configValue: string;

  @Column({ type: 'text', nullable: true })
  description?: string;

  @Column({ type: 'int', default: 1 })
  version: number;
}
