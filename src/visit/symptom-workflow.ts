import { vietnameseSymptomName } from '../triage/symptom-labels';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { VisitStatus } from './enums/visit-status.enum';

export interface SymptomDeclaration {
  chiefComplaint: string;
  symptomCodes: string[];
  noCurrentSymptoms: boolean;
  symptomOnset?: string;
  symptomDuration?: string;
  symptomSeverity?: string;
  patientNote?: string;
  completed: boolean;
  revision: number;
  savedAt: string;
  recordedBy: string;
}

export interface MappingRule {
  id?: string;
  symptomCode: string;
  symptomName: string;
  priorityWeight: number;
  isRedFlag: boolean;
  targetDepartment: { code: string; name: string; isActive: boolean; roomType?: string };
}

export function recommendSymptoms(codes: string[], rules: MappingRule[]) {
  const matched = rules
    .filter((rule) => codes.includes(rule.symptomCode) && rule.targetDepartment?.isActive)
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
  return {
    status: isRedFlag ? 'REVIEW_REQUIRED' : candidates.length ? 'RECOMMENDED' : 'INSUFFICIENT_DATA',
    recommendedDepartment: candidates[0] ?? null,
    candidates,
    isRedFlag,
    evidence: matched.map((rule) => ({
      ruleId: rule.id,
      symptomCode: rule.symptomCode,
      symptomName: vietnameseSymptomName(rule.symptomName),
      departmentCode: rule.targetDepartment.code,
      priorityWeight: rule.priorityWeight,
    })),
    missingInformation: candidates.length
      ? []
      : ['Bổ sung triệu chứng theo danh mục hoặc ghi lý do chọn phòng thủ công.'],
    message:
      candidates.length || isRedFlag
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

export function validateDeclaration(input: {
  chiefComplaint?: string;
  symptomCodes?: string[];
  noCurrentSymptoms?: boolean;
  completed?: boolean;
}) {
  if (input.noCurrentSymptoms && input.symptomCodes?.length)
    throw new BadRequestException(
      'Không thể đồng thời chọn triệu chứng và Không có triệu chứng hiện tại.',
    );
  if (
    input.completed &&
    (!input.chiefComplaint?.trim() || (!input.noCurrentSymptoms && !input.symptomCodes?.length))
  ) {
    throw new BadRequestException(
      'Nhập lý do khám và chọn triệu chứng hoặc Không có triệu chứng hiện tại.',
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
