import { Check, Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';

@Entity('patient_otps')
@Check('ck_patient_otp_email_canonical', `length(btrim(email)) > 0 AND email = lower(btrim(email))`)
@Check('ck_patient_otp_hash_format', `"otpCode" ~ '^[0-9a-f]{64}$'`)
@Check('ck_patient_otp_attempts_nonnegative', `"failedAttempts" >= 0`)
@Check(
  'ck_patient_otp_finite_times',
  `isfinite("expiresAt") AND ("lockedUntil" IS NULL OR isfinite("lockedUntil"))`,
)
export class PatientOtp extends BaseEntity {
  @Column({ type: 'varchar', length: 255 })
  @Index('idx_patient_otps_email')
  email: string;

  @Column({ type: 'varchar', length: 64 })
  // SHA-256 hexadecimal digest, never the six-digit OTP itself.
  otpCode: string;

  @Column({ type: 'timestamp with time zone' })
  expiresAt: Date;

  @Column({ type: 'int', default: 0 })
  failedAttempts: number;

  @Column({ type: 'boolean', default: false })
  isUsed: boolean;

  @Column({ type: 'timestamp with time zone', nullable: true })
  lockedUntil?: Date | null;
}
