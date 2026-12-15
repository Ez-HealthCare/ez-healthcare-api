import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { analyzePilotKeywords, normalizeKeywordText } from '../triage/pilot-keywords';
import { recommendSymptoms, type MappingRule, type SymptomDeclaration } from './symptom-workflow';

type DeclarationVisit = {
  id: string;
  patientDeclaration?: SymptomDeclaration | null;
  nurseDeclaration?: SymptomDeclaration | null;
};
// Anchors resolve candidates through the current Admin mapping, never directly assign a room.
const anchors: Record<string, string> = {
  COUGH: 'SYM_COUGH_CHEST',
  PRODUCTIVE_COUGH: 'SYM_COUGH_CHEST',
  PROLONGED_COUGH: 'SYM_PROLONGED_COUGH',
  THROAT_IRRITATION: 'SYM_COUGH_CHEST',
  BP_FOLLOWUP: 'SYM_BP_RECHECK',
  BP_HISTORY: 'SYM_BP_RECHECK',
  DYSURIA: 'SYM_DYSURIA',
  URINARY_FREQUENCY: 'SYM_DYSURIA',
  HEMATURIA: 'SYM_HEMATURIA',
  FLANK_PAIN: 'SYM_FLANK_PAIN',
};

export function recommendVisitSymptoms(visit: DeclarationVisit, rules: MappingRule[]) {
  const declaration = visit.nurseDeclaration ?? visit.patientDeclaration;
  const structured = recommendSymptoms(declaration?.symptomCodes ?? [], rules);
  const sources = [
    { source: 'PATIENT' as const, declaration: visit.patientDeclaration },
    { source: 'NURSE' as const, declaration: visit.nurseDeclaration },
  ].filter((item) => item.declaration);
  const reasons = new Set<string>();
  const evidence = sources.flatMap(({ source, declaration: input }) => {
    const analysis = analyzePilotKeywords(input!);
    for (const reason of analysis.reviewReasons) reasons.add(reason);
    return analysis.evidence.map((item) => {
      const anchor = rules.find((rule) => rule.symptomCode === anchors[item.finding]);
      const room = anchor?.targetDepartment;
      const valid =
        room?.isActive &&
        !room.archivedAt &&
        room.roomType === 'CONSULTATION' &&
        !anchor?.isRedFlag;
      const department = valid ? { code: room.code, name: room.name } : null;
      if (item.assertion === 'AFFIRMED' && ['DIRECT', 'CONTEXT'].includes(item.kind) && !department)
        reasons.add('MAPPING_UNAVAILABLE');
      return {
        ...item,
        departmentCode: department?.code ?? null,
        department,
        source,
        revision: input!.revision,
      };
    });
  });
  const candidates = [
    ...new Map(
      evidence
        .filter(
          (item) =>
            item.assertion === 'AFFIRMED' &&
            ['DIRECT', 'CONTEXT'].includes(item.kind) &&
            item.department,
        )
        .map((item) => [item.department!.code, item.department!]),
    ).values(),
  ];
  const allDepartments = new Set([
    ...structured.candidates.map((item) => item.code),
    ...candidates.map((item) => item.code),
  ]);
  if (allDepartments.size > 1) reasons.add('MULTIPLE_SPECIALTIES');
  // Keep both declarations visible: a Nurse correction is not allowed to erase Patient evidence.
  for (const item of evidence) {
    if (
      item.assertion === 'AFFIRMED' &&
      evidence.some((other) => other.finding === item.finding && other.assertion === 'NEGATED')
    )
      reasons.add('CONTRADICTORY_FINDING');
  }
  for (const item of evidence.filter((item) => item.assertion === 'NEGATED')) {
    const selectedCodes = declaration?.symptomCodes ?? [];
    if (
      selectedCodes.includes(anchors[item.finding]) ||
      (normalizeKeywordText(item.alias) === 'ho' &&
        selectedCodes.some((code) => ['SYM_COUGH_CHEST', 'SYM_PROLONGED_COUGH'].includes(code)))
    )
      reasons.add('CONTRADICTORY_FINDING');
  }
  const reviewReasons = [...reasons].sort();
  const version = analyzePilotKeywords({}).version;
  const token = createHash('sha256')
    .update(
      JSON.stringify({
        visitId: visit.id,
        patient: visit.patientDeclaration ?? null,
        nurse: visit.nurseDeclaration ?? null,
        version,
        rules: [...rules]
          .sort((a, b) => a.symptomCode.localeCompare(b.symptomCode))
          .map((rule) => ({
            id: rule.id,
            code: rule.symptomCode,
            name: rule.symptomName,
            weight: rule.priorityWeight,
            redFlag: rule.isRedFlag,
            department: rule.targetDepartment,
          })),
      }),
    )
    .digest('hex');
  const needsReview = reviewReasons.length > 0;
  return {
    ...structured,
    ...(needsReview
      ? {
          status: 'REVIEW_REQUIRED',
          recommendedDepartment: structured.isRedFlag ? structured.recommendedDepartment : null,
          message:
            'Đối chiếu keyword với bản khai gốc và triệu chứng đã xác minh trước khi chọn phòng. Ghi lý do khi chọn thủ công.',
          missingInformation: ['Có thông tin cần xác minh trong đề xuất keyword.'],
        }
      : {}),
    revision: declaration?.revision ?? 0,
    source: visit.nurseDeclaration ? 'NURSE' : 'PATIENT',
    keywordReview: {
      version,
      token,
      required: evidence.length > 0,
      evidence,
      candidates,
      reviewReasons,
      status: needsReview
        ? 'REVIEW_REQUIRED'
        : candidates.length
          ? 'SUGGESTION_AVAILABLE'
          : 'INSUFFICIENT_DATA',
    },
  };
}

export function assertKeywordReview(
  recommendation: ReturnType<typeof recommendVisitSymptoms>,
  input: { keywordReviewConfirmed?: boolean; keywordReviewToken?: string },
) {
  if (!recommendation.keywordReview.required) return;
  if (input.keywordReviewConfirmed !== true)
    throw new BadRequestException(
      'Đối chiếu đề xuất keyword với người bệnh và tích xác nhận trước khi phân phòng.',
    );
  if (input.keywordReviewToken !== recommendation.keywordReview.token)
    throw new ConflictException(
      'Bản khai hoặc cấu hình gợi ý đã thay đổi. Tải lại đề xuất và xác minh lại trước khi phân phòng.',
    );
}
