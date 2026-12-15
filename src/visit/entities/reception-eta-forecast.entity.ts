import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { QueueTicket } from './queue-ticket.entity';

@Entity('reception_eta_forecasts')
@Check('reception_eta_forecasts_version_check', 'version > 0')
@Check(
  'ck_reception_forecast_finite_times',
  `isfinite(queued_at) AND isfinite(calculated_at) AND (estimated_start_at IS NULL OR isfinite(estimated_start_at)) AND (actual_started_at IS NULL OR isfinite(actual_started_at))`,
)
export class ReceptionEtaForecast {
  @PrimaryColumn({ name: 'ticket_id', type: 'uuid' })
  ticketId: string;

  @ManyToOne(() => QueueTicket, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'ticket_id',
    foreignKeyConstraintName: 'reception_eta_forecasts_ticket_id_fkey',
  })
  ticket: QueueTicket;

  @PrimaryColumn({ name: 'queued_at', type: 'timestamptz' })
  queuedAt: Date;

  @PrimaryColumn({ type: 'int' })
  version: number;

  @Column({ name: 'calculated_at', type: 'timestamptz' })
  calculatedAt: Date;

  @Column({ name: 'estimated_start_at', type: 'timestamptz', nullable: true })
  estimatedStartAt: Date | null;

  @Column({ name: 'actual_started_at', type: 'timestamptz', nullable: true })
  actualStartedAt: Date | null;
}
