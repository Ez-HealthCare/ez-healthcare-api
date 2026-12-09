import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';
import { User } from '../../database/entities/user.entity';
import { ReceptionDeskShift } from './reception-desk-shift.entity';
import type { Visit } from './visit.entity';
import { QueueTicketKind, QueueTicketStatus } from '../enums/queue-ticket.enum';

@Entity('queue_tickets')
@Check('ck_queue_ticket_sequence_positive', 'sequence > 0')
@Check('ck_queue_ticket_call_attempts_nonnegative', 'call_attempts >= 0')
@Check('ck_queue_ticket_scope_nonblank', 'length(btrim(scope_key)) > 0')
@Check('ck_queue_ticket_display_nonblank', 'length(btrim(display_number)) > 0')
@Check('ck_queue_ticket_idempotency_nonblank', 'length(btrim(idempotency_key)) > 0')
@Check('ck_queue_ticket_reissue_not_self', 'reissue_of_id IS NULL OR reissue_of_id <> id')
@Check(
  'ck_queue_ticket_reception_code',
  `reception_desk_code IS NULL OR reception_desk_code ~ '^(0[1-9]|[1-9][0-9])$'`,
)
@Index('uq_queue_ticket_sequence', ['kind', 'scopeKey', 'businessDate', 'sequence'], {
  unique: true,
})
@Index('uq_queue_ticket_idempotency', ['idempotencyKey'], { unique: true })
@Index('idx_queue_ticket_visit_kind', ['visitId', 'kind'])
@Index('uq_queue_ticket_current_visit_kind', ['visitId', 'kind'], {
  unique: true,
  where: `"status" IN ('ACTIVE', 'CALLED', 'PAUSED')`,
})
@Index('idx_queue_ticket_active_queue', ['businessDate', 'kind', 'scopeKey', 'status', 'queuedAt'])
@Index('uq_reception_desk_held_ticket', ['receptionDeskCode'], {
  unique: true,
  where: "kind = 'HALL' AND status = 'CALLED' AND reception_desk_code IS NOT NULL",
})
export class QueueTicket extends BaseEntity {
  @Column({ name: 'visit_id', type: 'uuid' })
  visitId: string;

  @ManyToOne('Visit', { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'visit_id', foreignKeyConstraintName: 'FK_queue_ticket_visit' })
  visit: Visit;

  @Column({ type: 'enum', enum: QueueTicketKind, enumName: 'queue_ticket_kind_enum' })
  kind: QueueTicketKind;

  @Column({ name: 'scope_key', type: 'varchar', length: 100 })
  scopeKey: string;

  @Column({ name: 'business_date', type: 'date' })
  businessDate: string;

  @Column({ type: 'int' })
  sequence: number;

  @Column({ name: 'display_number', type: 'varchar', length: 30 })
  displayNumber: string;

  @Column({
    type: 'enum',
    enum: QueueTicketStatus,
    enumName: 'queue_ticket_status_enum',
    default: QueueTicketStatus.ACTIVE,
  })
  status: QueueTicketStatus;

  @Column({ name: 'issued_by_id', type: 'uuid', nullable: true })
  issuedById?: string;

  @ManyToOne(() => User, { nullable: true })
  @JoinColumn({ name: 'issued_by_id', foreignKeyConstraintName: 'FK_queue_ticket_issuer' })
  issuedBy?: User;

  @Column({ name: 'reissue_of_id', type: 'uuid', nullable: true })
  reissueOfId?: string;

  @ManyToOne(() => QueueTicket, { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'reissue_of_id', foreignKeyConstraintName: 'FK_queue_ticket_reissue' })
  reissueOf?: QueueTicket;

  @Column({ name: 'reissue_reason', type: 'text', nullable: true })
  reissueReason?: string;

  @Column({ name: 'idempotency_key', type: 'varchar', length: 100 })
  idempotencyKey: string;

  @Column({ type: 'varchar', length: 40, nullable: true })
  operation?: string;

  @Column({ name: 'request_fingerprint', type: 'char', length: 64, nullable: true })
  requestFingerprint?: string;

  @Column({ name: 'queued_at', type: 'timestamptz' })
  queuedAt: Date;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  @Column({ name: 'call_attempts', type: 'int', default: 0 })
  callAttempts: number;

  @Column({ name: 'last_called_at', type: 'timestamptz', nullable: true })
  lastCalledAt?: Date;

  @Column({ name: 'reception_desk_shift_id', type: 'uuid', nullable: true })
  receptionDeskShiftId?: string | null;

  @ManyToOne(() => ReceptionDeskShift, { nullable: true })
  @JoinColumn({
    name: 'reception_desk_shift_id',
    foreignKeyConstraintName: 'queue_tickets_reception_desk_shift_id_fkey',
  })
  receptionDeskShift?: ReceptionDeskShift;

  @Column({ name: 'reception_desk_code', type: 'varchar', length: 2, nullable: true })
  receptionDeskCode?: string | null;

  @Column({ name: 'verification_started_at', type: 'timestamptz', nullable: true })
  verificationStartedAt?: Date | null;

  @Column({ name: 'reception_released_at', type: 'timestamptz', nullable: true })
  receptionReleasedAt?: Date | null;
}
