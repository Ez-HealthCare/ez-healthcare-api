import { PILOT_MAPPING_VERSION, PILOT_ROUTING_RULES } from '../triage/pilot-mapping';
import { vietnameseSymptomName } from '../triage/symptom-labels';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { VisitStatus } from './enums/visit-status.enum';

export interface SymptomDeclaration {
  chiefComplaint: string;
  symptomCodes: string[];
  noCurrentSymptoms: boolean;
  freeTextSymptomsVerified?: boolean;
  symptomOnset?: string;
  symptomSeverity?: string;
  patientNote?: string;
  completed: boolean;
  revision: number;
  savedAt: string;
  recordedBy: string;
}

// Project persisted JSON onto the current API contract, including rows written before migration.
export function toSymptomDeclaration(declaration?: SymptomDeclaration | null) {
  if (declaration == null) return declaration;
  return {
    chiefComplaint: declaration.chiefComplaint,
    symptomCodes: declaration.symptomCodes,
    noCurrentSymptoms: declaration.noCurrentSymptoms,
    freeTextSymptomsVerified: declaration.freeTextSymptomsVerified,
    symptomOnset: declaration.symptomOnset,
    symptomSeverity: declaration.symptomSeverity,
    patientNote: declaration.patientNote,
    completed: declaration.completed,
    revision: declaration.revision,
    savedAt: declaration.savedAt,
    recordedBy: declaration.recordedBy,
  };
}

export interface MappingRule {
  id?: string;
  symptomCode: string;
  symptomName: string;
  priorityWeight: number;
  isRedFlag: boolean;
  targetDepartment: {
    code: string;
    name: string;
    isActive: boolean;
    roomType?: string;
    archivedAt?: Date | string | null;
  };
}

export function recommendSymptoms(codes: string[], rules: MappingRule[]) {
  const matched = rules
    .filter(
      (rule) =>
        codes.includes(rule.symptomCode) &&
        rule.targetDepartment?.isActive &&
        !rule.targetDepartment.archivedAt,
    )
    .sort(
      (a, b) =>
        Number(b.isRedFlag) - Number(a.isRedFlag) ||
        b.priorityWeight - a.priorityWeight ||
        a.symptomCode.localeCompare(b.symptomCode),
    );
  // Initial routing is for consultation; emergency destinations require the separate review flow.
  const eligible = matched.filter(
    (rule) =>
      rule.targetDepartment.roomType === 'CONSULTATION' ||
      (rule.isRedFlag && rule.targetDepartment.roomType === 'EMERGENCY'),
  );
  const candidates = [
    ...new Map(
      eligible.map((rule) => [rule.targetDepartment.code, rule.targetDepartment]),
    ).values(),
  ];
  const isRedFlag = matched.some((rule) => rule.isRedFlag);
  const ambiguous = !isRedFlag && candidates.length > 1;
  const recommendedDepartment = isRedFlag
    ? (eligible.find((rule) => rule.isRedFlag)?.targetDepartment ?? null)
    : candidates.length === 1
      ? candidates[0]
      : null;
  return {
    status:
      isRedFlag || ambiguous
        ? 'REVIEW_REQUIRED'
        : candidates.length
          ? 'RECOMMENDED'
          : 'INSUFFICIENT_DATA',
    recommendedDepartment,
    candidates,
    isRedFlag,
    evidence: matched.map((rule) => {
      const pilot = PILOT_ROUTING_RULES.find(
        (item) =>
          !rule.isRedFlag &&
          item.symptomCode === rule.symptomCode &&
          item.symptomName === vietnameseSymptomName(rule.symptomName) &&
          item.targetDeptCode === rule.targetDepartment.code,
      );
      return {
        ruleId: rule.id,
        symptomCode: rule.symptomCode,
        symptomName: vietnameseSymptomName(rule.symptomName),
        departmentCode: rule.targetDepartment.code,
        priorityWeight: rule.priorityWeight,
        mappingVersion: pilot ? PILOT_MAPPING_VERSION : null,
        sourceIds: pilot?.sourceIds ?? [],
      };
    }),
    missingInformation: ambiguous
      ? ['Có nhiều chuyên khoa phù hợp. Điều dưỡng đối chiếu trực tiếp và ghi lý do chọn phòng.']
      : candidates.length
        ? []
        : ['Bổ sung triệu chứng theo danh mục hoặc ghi lý do chọn phòng thủ công.'],
    message: ambiguous
      ? 'Có nhiều chuyên khoa phù hợp; cần Điều dưỡng xác minh và chọn phòng có lý do. Gợi ý không phải chẩn đoán.'
      : candidates.length || isRedFlag
        ? 'Gợi ý hỗ trợ Điều dưỡng, không thay thế chẩn đoán của Bác sĩ.'
        : 'Chưa đủ căn cứ gợi ý',
  };
}

export function assertPatientDeclarationEditable(
  visit: {
    patientId: string;
    status: VisitStatus;
    triageStartedAt?: Date | null;
    intakeCompletedAt?: Date;
  },
  patientId: string,
) {
  if (visit.patientId !== patientId)
    throw new ForbiddenException('Bạn chỉ được khai triệu chứng cho lượt khám của mình.');
  if (
    visit.triageStartedAt ||
    visit.intakeCompletedAt ||
    ![
      VisitStatus.HALL_WAITING,
      VisitStatus.RECEPTION_VERIFIED,
      VisitStatus.TRIAGE_PENDING,
    ].includes(visit.status)
  ) {
    throw new ConflictException(
      'Điều dưỡng đã bắt đầu sàng lọc hoặc lượt không còn cho phép sửa. Bản tự khai được giữ nguyên; vui lòng trao đổi với Điều dưỡng để bổ sung.',
    );
  }
}

export function validateDeclaration(
  input: {
    freeTextSymptomsVerified?: boolean;
    chiefComplaint?: string;
    symptomCodes?: string[];
    noCurrentSymptoms?: boolean;
    completed?: boolean;
  },
  allowNurseFreeText = false,
) {
  if (input.noCurrentSymptoms && input.symptomCodes?.length)
    throw new BadRequestException(
      'Không thể đồng thời chọn triệu chứng và Không có triệu chứng hiện tại.',
    );
  if (
    input.completed &&
    (!input.chiefComplaint?.trim() ||
      (!input.noCurrentSymptoms &&
        !input.symptomCodes?.length &&
        !(allowNurseFreeText && input.freeTextSymptomsVerified === true)))
  ) {
    throw new BadRequestException(
      'Nhập lý do khám và chọn triệu chứng, Không có triệu chứng hiện tại hoặc xác minh triệu chứng bằng văn bản tại phiếu Điều dưỡng.',
    );
  }
}

export function assertAssignmentReason(
  code: string,
  recommendation: ReturnType<typeof recommendSymptoms>,
  reason?: string,
) {
  if (recommendation.recommendedDepartment?.code !== code && !reason?.trim()) {
    throw new BadRequestException(
      'Cần ghi lý do khi chọn khác gợi ý hoặc khi chưa đủ căn cứ gợi ý.',
    );
  }
}
