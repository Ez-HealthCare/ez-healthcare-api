import { MigrationInterface, QueryRunner } from 'typeorm';

const checks = [
  [
    'reception_eta_forecasts',
    'ck_reception_forecast_finite_times',
    `isfinite(queued_at) AND isfinite(calculated_at) AND (estimated_start_at IS NULL OR isfinite(estimated_start_at)) AND (actual_started_at IS NULL OR isfinite(actual_started_at))`,
  ],
  [
    'patient_otps',
    'ck_patient_otp_email_canonical',
    `length(btrim(email)) > 0 AND email = lower(btrim(email))`,
  ],
  ['patient_otps', 'ck_patient_otp_hash_format', `"otpCode" ~ '^[0-9a-f]{64}$'`],
  ['patient_otps', 'ck_patient_otp_attempts_nonnegative', `"failedAttempts" >= 0`],
  [
    'patient_otps',
    'ck_patient_otp_finite_times',
    `isfinite("expiresAt") AND ("lockedUntil" IS NULL OR isfinite("lockedUntil"))`,
  ],
  ['notifications', 'ck_notification_type_present', `length(btrim(type)) > 0`],
  ['notifications', 'ck_notification_title_present', `length(btrim(title)) > 0`],
  ['notifications', 'ck_notification_message_present', `length(btrim(message)) > 0`],
  [
    'notifications',
    'ck_notification_metadata_object',
    `metadata IS NULL OR jsonb_typeof(metadata) = 'object'`,
  ],
  ['notifications', 'ck_notification_read_finite', `read_at IS NULL OR isfinite(read_at)`],
  ['audit_logs', 'ck_audit_action_present', `length(btrim(action)) > 0`],
  ['audit_logs', 'ck_audit_target_type_present', `length(btrim(target_entity_type)) > 0`],
  [
    'audit_logs',
    'ck_audit_actor_role_present',
    `actor_role IS NULL OR length(btrim(actor_role)) > 0`,
  ],
  [
    'audit_logs',
    'ck_audit_metadata_object',
    `metadata IS NULL OR jsonb_typeof(metadata) = 'object'`,
  ],
  ['audit_logs', 'ck_audit_created_finite', `isfinite(created_at)`],
] as const;
export class NormalizeSupportTables1792390000000 implements MigrationInterface {
  name = 'NormalizeSupportTables1792390000000';
  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error('Support table normalization requires transaction and backup.');
    await runner.query(`SET LOCAL lock_timeout='3s'`);
    await runner.query(`SET LOCAL statement_timeout='20s'`);
    await runner.query(
      'LOCK TABLE reception_eta_forecasts,patient_otps,notifications,audit_logs IN ACCESS EXCLUSIVE MODE',
    );
    for (const [table, name, expression] of checks) {
      const [invalid] = await runner.query(
        `SELECT count(*)::int count FROM ${table} WHERE NOT (${expression})`,
      );
      if (invalid.count)
        throw new Error(`Existing records violate ${name}; no historical records changed.`);
    }
    const [versionCheck] = await runner.query(`SELECT count(*)::int count FROM pg_constraint
      WHERE conrelid='reception_eta_forecasts'::regclass AND conname='reception_eta_forecasts_version_check'
        AND convalidated AND pg_get_constraintdef(oid,true)='CHECK (version > 0)'`);
    if (!versionCheck.count)
      throw new Error('Expected ETA forecast version constraint is missing.');
    for (const [table, name, expression] of checks)
      await runner.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (${expression})`);
  }
  async down(runner: QueryRunner): Promise<void> {
    for (const [table, name] of [...checks].reverse())
      await runner.query(`ALTER TABLE ${table} DROP CONSTRAINT ${name}`);
  }
}
