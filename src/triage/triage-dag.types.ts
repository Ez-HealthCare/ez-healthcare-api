import type { Department } from '../department/entities/department.entity';
import type { Visit } from '../visit/entities/visit.entity';
import type { VisitStep } from '../visit/entities/visit-step.entity';

export interface DagEdge {
  from: string;
  to: string;
  type: string;
  reason: string;
}

export interface ClinicalOrderInput {
  orders: string[];
  workingDiagnosis?: string;
  pregnancySuspected?: boolean;
  symptoms?: string[];
  doctorNotes?: string;
}

export interface RequestedDiagnostic {
  code: string;
  service?: { code: string; name: string; room: string };
}

export interface PersistOrderStepsParams {
  visit: Visit;
  doctorId: string;
  dto: ClinicalOrderInput;
  clinicCode: string;
  requested: RequestedDiagnostic[];
  rooms: string[];
  edges: DagEdge[];
  deptMap: Map<string, Department>;
  priorSteps: VisitStep[];
  appendRound: boolean;
}
