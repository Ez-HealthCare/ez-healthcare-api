import { Check, Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';
import { QueueTicketKind } from '../enums/queue-ticket.enum';

@Entity('queue_counters')
@Check('ck_queue_counter_last_issued_nonnegative', 'last_issued >= 0')
@Check('ck_queue_counter_scope_nonblank', 'length(btrim(scope_key)) > 0')
@Check('ck_queue_counter_hall_scope', "kind <> 'HALL' OR scope_key = 'FACILITY'")
@Index('uq_queue_counter_scope_day', ['kind', 'scopeKey', 'businessDate'], { unique: true })
export class QueueCounter extends BaseEntity {
  @Column({ type: 'enum', enum: QueueTicketKind, enumName: 'queue_ticket_kind_enum' })
  kind: QueueTicketKind;

  @Column({ name: 'scope_key', type: 'varchar', length: 100 })
  scopeKey: string;

  @Column({ name: 'business_date', type: 'date' })
  businessDate: string;

  @Column({ name: 'last_issued', type: 'int', default: 0 })
  lastIssued: number;
}
