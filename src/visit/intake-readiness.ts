import { validateDeclaration } from './symptom-workflow';
import type { Visit } from './entities/visit.entity';

export function hasCompleteVitals(vital: unknown): boolean {
  if (!vital || typeof vital !== 'object') return false;
  const values = vital as Record<string, unknown>;
  return [
    ['bloodPressureSystolic', 40, 260],
    ['bloodPressureDiastolic', 30, 160],
    ['heartRate', 30, 240],
    ['temperature', 34, 43],
    ['spo2', 50, 100],
    ['respiratoryRate', 8, 60],
  ].every(([field, min, max]) => {
    const raw = values[String(field)];
    if ((typeof raw !== 'number' && typeof raw !== 'string') || String(raw).trim() === '')
      return false;
    const number = Number(raw);
    const integerRequired = [
      'bloodPressureSystolic',
      'bloodPressureDiastolic',
      'heartRate',
      'respiratoryRate',
    ].includes(String(field));
    return (
      Number.isFinite(number) &&
      (!integerRequired || Number.isInteger(number)) &&
      number >= Number(min) &&
      number <= Number(max)
    );
  });
}

export function isIntakeReady(
  visit: Pick<Visit, 'intakeCompletedAt' | 'vital' | 'nurseDeclaration'>,
): boolean {
  if (
    !visit.intakeCompletedAt ||
    !hasCompleteVitals(visit.vital) ||
    !visit.nurseDeclaration?.completed
  )
    return false;
  try {
    validateDeclaration(visit.nurseDeclaration, true);
    return true;
  } catch {
    return false;
  }
}
