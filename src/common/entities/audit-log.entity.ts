import { Check, Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity('audit_logs')
@Check('ck_audit_action_present', `length(btrim(action)) > 0`)
@Check('ck_audit_target_type_present', `length(btrim(target_entity_type)) > 0`)
@Check('ck_audit_actor_role_present', `actor_role IS NULL OR length(btrim(actor_role)) > 0`)
@Check('ck_audit_metadata_object', `metadata IS NULL OR jsonb_typeof(metadata) = 'object'`)
@Check('ck_audit_created_finite', `isfinite(created_at)`)
export class AuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('idx_audit_logs_action')
  @Column({ name: 'action', type: 'varchar', length: 50 })
  action: string;

  @Index('idx_audit_logs_actor_id')
  @Column({ name: 'actor_id', type: 'uuid', nullable: true })
  actorId?: string | null;

  @Column({ name: 'actor_role', type: 'varchar', length: 50, nullable: true })
  actorRole?: string | null;

  @Column({ name: 'target_entity_type', type: 'varchar', length: 50 })
  targetEntityType: string;

  @Index('idx_audit_logs_target')
  @Column({ name: 'target_entity_id', type: 'uuid' })
  targetEntityId: string;

  @Column({ name: 'metadata', type: 'jsonb', nullable: true })
  metadata?: Record<string, any> | null;

  @Column({ name: 'ip_address', type: 'inet', nullable: true })
  ipAddress?: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
