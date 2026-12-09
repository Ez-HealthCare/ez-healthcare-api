const dictionary = {
  version: 'pilot-keywords-v1.1',
  status: 'TECHNICAL_PREVIEW',
  language: 'vi',
  rules: [
    {
      id: 'KW-RESP-01',
      finding: 'COUGH',
      label: 'Ho',
      departmentCode: 'P.105',
      kind: 'DIRECT',
      aliases: ['ho nhiều', 'ho khan', 'ho liên tục', 'ho dai dẳng'],
    },
    {
      id: 'KW-RESP-02',
      finding: 'PRODUCTIVE_COUGH',
      label: 'Ho có đờm',
      departmentCode: 'P.105',
      kind: 'DIRECT',
      aliases: ['ho có đờm', 'ho có đàm', 'ho có đòm', 'ho khạc đờm', 'ho ra đờm'],
    },
    {
      id: 'KW-RESP-03',
      finding: 'PROLONGED_COUGH',
      label: 'Ho kéo dài',
      departmentCode: 'P.105',
      kind: 'DIRECT',
      aliases: ['ho kéo dài', 'ho lâu ngày'],
    },
    {
      id: 'KW-RESP-04',
      finding: 'THROAT_IRRITATION',
      label: 'Đau hoặc rát họng',
      departmentCode: 'P.105',
      kind: 'SUPPORTING',
      aliases: ['rát cổ', 'rát họng', 'đau họng', 'đau cổ họng'],
    },
    {
      id: 'KW-CARD-01',
      finding: 'BP_FOLLOWUP',
      label: 'Kiểm tra hoặc tái khám huyết áp',
      departmentCode: 'P.103',
      kind: 'CONTEXT',
      aliases: [
        'tái khám huyết áp',
        'kiểm tra huyết áp',
        'đo lại huyết áp',
        'tái khám tăng huyết áp',
      ],
    },
    {
      id: 'KW-CARD-02',
      finding: 'BP_HISTORY',
      label: 'Người bệnh khai tiền sử tăng huyết áp',
      departmentCode: 'P.103',
      kind: 'CONTEXT',
      aliases: [
        'tiền sử tăng huyết áp',
        'đã được chẩn đoán tăng huyết áp',
        'đang điều trị tăng huyết áp',
      ],
    },
    {
      id: 'KW-URO-01',
      finding: 'DYSURIA',
      label: 'Đau hoặc buốt khi tiểu',
      departmentCode: 'P.106',
      kind: 'DIRECT',
      aliases: ['tiểu buốt', 'đái buốt', 'đau khi tiểu', 'đau khi đi tiểu'],
    },
    {
      id: 'KW-URO-02',
      finding: 'URINARY_FREQUENCY',
      label: 'Tiểu nhiều lần',
      departmentCode: 'P.106',
      kind: 'DIRECT',
      aliases: ['tiểu nhiều lần', 'đái nhiều lần', 'tiểu lắt nhắt'],
    },
    {
      id: 'KW-URO-03',
      finding: 'HEMATURIA',
      label: 'Người bệnh khai nước tiểu có máu',
      departmentCode: 'P.106',
      kind: 'DIRECT',
      aliases: ['tiểu ra máu', 'đái ra máu', 'nước tiểu có máu', 'tiểu máu'],
    },
    {
      id: 'KW-URO-04',
      finding: 'FLANK_PAIN',
      label: 'Đau vùng hông lưng',
      departmentCode: 'P.106',
      kind: 'DIRECT',
      aliases: ['đau hông lưng', 'đau vùng hông lưng', 'đau vùng mạn sườn'],
    },
    {
      id: 'KW-GENERAL-01',
      finding: 'NONSPECIFIC',
      label: 'Thông tin chưa đủ để gợi ý chuyên khoa',
      departmentCode: null,
      kind: 'SUPPORTING',
      aliases: ['đau đầu', 'chóng mặt', 'mệt mỏi', 'đau lưng', 'ho', 'tiểu nhiều'],
    },
    {
      id: 'KW-REVIEW-01',
      finding: 'URGENT_REVIEW',
      label: 'Thông tin cần nhân viên y tế đánh giá trực tiếp',
      departmentCode: null,
      kind: 'REVIEW',
      aliases: ['khó thở', 'đau ngực', 'tức ngực', 'ho ra máu', 'ngất xỉu', 'co giật'],
    },
  ],
};

export const KEYWORD_VERSION = dictionary.version;
export const KEYWORD_RULES = dictionary.rules;

/** Lookup normalization only. Original declaration text must remain unchanged. */
export function normalizeKeywordText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function contains(text: string, phrase: string): boolean {
  return ` ${text} `.includes(` ${normalizeKeywordText(phrase)} `);
}

/** Conservative, standalone preview. Never writes symptom codes or assigns a room. */
export function analyzePilotKeywords(input: {
  chiefComplaint?: string;
  patientNote?: string;
  noCurrentSymptoms?: boolean;
}) {
  const evidence: Array<{
    ruleId: string;
    finding: string;
    label: string;
    alias: string;
    field: string;
    originalClause: string;
    assertion: 'AFFIRMED' | 'NEGATED' | 'VERIFY';
    departmentCode: string | null;
    kind: string;
  }> = [];
  const reasons = new Set<string>();
  for (const field of ['chiefComplaint', 'patientNote'] as const) {
    const original = input[field] ?? '';
    // Protect "không chỉ" from the contrast separator; its interpretation needs a human.
    const clauses = original.split(/[,.!?;:\n]+|\bnh(?:ưng|ung)\b|\btuy nhi(?:ên|en)\b/iu);
    for (const originalClause of clauses) {
      const normalized = normalizeKeywordText(originalClause)
        .replace(/[^a-z0-9 ]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!normalized) continue;
      const uncertain =
        /\b(co the|nghi ngo|hinh nhu|khong ro|khong chac|khong chi|khong phai la khong|chua het|khong giam|khong do|da het|het ho|tung bi|truoc day)\b/.test(
          normalized,
        );
      const otherPerson =
        /\b(me|bo|cha|ong|ba|con|vo|chong|anh|chi|em) (toi|minh|cua toi)\b/.test(normalized) ||
        /\b(tien su gia dinh|nguoi nha)\b/.test(normalized);
      // Whole-clause scope is deliberately conservative; mixed clauses are reviewed below.
      const negated = /\b(khong|chua|khong con|phu nhan)\b/.test(normalized);
      const mixed = negated && /\b(nhung|chi|song|lai|ma|con|kem)\b/.test(normalized);
      const historical = /\b(tien su|da tung|nam ngoai|thang truoc|tuan truoc)\b/.test(normalized);
      const matches = KEYWORD_RULES.flatMap((rule) =>
        rule.aliases
          .filter((alias) => {
            if (!contains(normalized, alias)) return false;
            if (normalizeKeywordText(alias) !== 'ho') return true;
            // Accent folding must not turn hồ/họ/hộ into the symptom ho.
            // Also exclude common unaccented administrative phrases (ho so/ho khau).
            const words =
              originalClause
                .normalize('NFC')
                .toLowerCase()
                .match(/[\p{L}\p{N}]+/gu) ?? [];
            return words.some(
              (word, index) =>
                word === 'ho' &&
                !['so', 'khau', 'chieu', 'ten'].includes(
                  normalizeKeywordText(words[index + 1] ?? ''),
                ),
            );
          })
          .map((alias) => ({ rule, alias })),
      );
      // Prefer the most specific phrase; bare "ho" must not shadow productive/prolonged cough.
      const specific = matches.filter(
        (match) =>
          !matches.some(
            (other) =>
              other !== match &&
              normalizeKeywordText(other.alias).length > normalizeKeywordText(match.alias).length &&
              contains(normalizeKeywordText(other.alias), match.alias),
          ),
      );
      for (const { rule, alias } of specific) {
        const negationIndex = normalized.search(/\b(khong|chua|phu nhan)\b/);
        const aliasIndex = ` ${normalized} `.indexOf(` ${normalizeKeywordText(alias)} `);
        const negationAfterFinding = negationIndex >= 0 && aliasIndex < negationIndex;
        const coordinatedNegation =
          negated &&
          /\bva\b/.test(normalized) &&
          new Set(specific.map((match) => match.rule.finding)).size > 1;
        const assertion =
          uncertain ||
          otherPerson ||
          mixed ||
          negationAfterFinding ||
          coordinatedNegation ||
          (historical && rule.kind !== 'CONTEXT')
            ? 'VERIFY'
            : negated
              ? 'NEGATED'
              : 'AFFIRMED';
        evidence.push({
          ruleId: rule.id,
          finding: rule.finding,
          label: rule.label,
          alias,
          field,
          originalClause: originalClause.trim(),
          assertion,
          departmentCode: rule.departmentCode,
          kind: rule.kind,
        });
        if (assertion === 'VERIFY') reasons.add('UNCERTAIN_CONTEXT');
        if (assertion === 'AFFIRMED' && rule.kind === 'REVIEW') reasons.add('DIRECT_REVIEW');
        if (assertion === 'AFFIRMED' && input.noCurrentSymptoms && rule.kind !== 'CONTEXT')
          reasons.add('NO_SYMPTOM_CONFLICT');
      }
    }
  }
  for (const item of evidence) {
    if (
      item.assertion === 'AFFIRMED' &&
      evidence.some((other) => other.finding === item.finding && other.assertion === 'NEGATED')
    )
      reasons.add('CONTRADICTORY_FINDING');
    if (
      item.assertion === 'AFFIRMED' &&
      ['COUGH', 'PRODUCTIVE_COUGH', 'PROLONGED_COUGH'].includes(item.finding) &&
      evidence.some(
        (other) => normalizeKeywordText(other.alias) === 'ho' && other.assertion === 'NEGATED',
      )
    )
      reasons.add('CONTRADICTORY_FINDING');
  }
  const candidateDepartmentCodes = [
    ...new Set(
      evidence
        .filter(
          (item) =>
            item.assertion === 'AFFIRMED' &&
            item.kind !== 'SUPPORTING' &&
            item.kind !== 'REVIEW' &&
            item.departmentCode &&
            (!input.noCurrentSymptoms || item.kind === 'CONTEXT'),
        )
        .map((item) => item.departmentCode as string),
    ),
  ].sort();
  if (candidateDepartmentCodes.length > 1) reasons.add('MULTIPLE_SPECIALTIES');
  return {
    version: KEYWORD_VERSION,
    evidence,
    candidateDepartmentCodes,
    reviewReasons: [...reasons].sort(),
    status: reasons.size
      ? 'REVIEW_REQUIRED'
      : candidateDepartmentCodes.length
        ? 'SUGGESTION_AVAILABLE'
        : 'INSUFFICIENT_DATA',
    suggestedDepartmentCode:
      reasons.size || candidateDepartmentCodes.length !== 1 ? null : candidateDepartmentCodes[0],
  };
}
