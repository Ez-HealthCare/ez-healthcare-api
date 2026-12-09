export interface VisitClinicalSnapshot {
  version: 1;
  capturedAt: string;
  source: 'PATIENT_PROFILE' | 'NURSE_REVIEW';
  allergies: string[] | null;
  isPregnant: boolean | null;
  allergiesVerifiedAt?: string;
  pregnancyVerifiedAt?: string;
  recordedBy?: string;
}

export function captureClinicalSnapshot(
  patient: { allergies?: string[] | null; gender?: string; isPregnant?: boolean },
  now = new Date(),
): VisitClinicalSnapshot {
  return {
    version: 1,
    capturedAt: now.toISOString(),
    source: 'PATIENT_PROFILE',
    allergies: Array.isArray(patient.allergies) ? [...patient.allergies] : null,
    isPregnant:
      patient.gender === 'MALE'
        ? false
        : patient.gender === 'FEMALE' && typeof patient.isPregnant === 'boolean'
          ? patient.isPregnant
          : null,
  };
}

export function reviewClinicalSnapshot(
  previous: VisitClinicalSnapshot | null | undefined,
  patient: Parameters<typeof captureClinicalSnapshot>[0],
  input: { allergies?: string[]; isPregnant?: boolean },
  actorId: string,
  now = new Date(),
): VisitClinicalSnapshot {
  const snapshot = previous ? { ...previous } : captureClinicalSnapshot(patient, now);
  if (input.allergies !== undefined) {
    snapshot.allergies = [...new Set(input.allergies.map((v) => v.trim()).filter(Boolean))];
    snapshot.allergiesVerifiedAt = now.toISOString();
  }
  if (input.isPregnant !== undefined) {
    snapshot.isPregnant = input.isPregnant;
    snapshot.pregnancyVerifiedAt = now.toISOString();
  }
  return { ...snapshot, source: 'NURSE_REVIEW', recordedBy: actorId };
}
