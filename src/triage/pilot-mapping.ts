/** Versioned academic routing data. Source symptoms do not validate a diagnosis or a treatment. */
export const PILOT_MAPPING_VERSION = 'pilot-routing-v1';
export interface PilotRoutingRule {
  symptomCode: string;
  symptomName: string;
  targetDeptCode: string;
  priorityWeight: number;
  sourceIds: string[];
  diseaseIds: string[];
  contraindicationTags?: string[];
}
export const PILOT_ROUTING_SOURCES = {
  'MED-BRONCHITIS': {
    title: 'Bệnh học Nội khoa tập 1, chương Hô hấp, Viêm phế quản cấp',
    locator:
      'Trang in 10–11, mục triệu chứng/chẩn đoán phân biệt; ảnh đã đối chiếu trong tmp-medical-source',
    url: null,
  },
  'MED-TB': {
    title: 'Bệnh học Nội khoa tập 1, chương Hô hấp, Lao phổi',
    locator: 'Trang in 91–92, mục 4.1–4.2',
    url: null,
  },
  'MED-BP': {
    title: 'Bệnh học Nội khoa tập 1, chương Tim mạch, Tăng huyết áp',
    locator: 'Trang in 201 và 207; không dùng đau đầu để xác định tăng huyết áp',
    url: null,
  },
  'MED-STONE': {
    title: 'Bệnh học Nội khoa tập 1, chương Thận–Tiết niệu, Sỏi tiết niệu',
    locator: 'Trang in 460, mục 3.1 Lâm sàng',
    url: null,
  },
  'CDC-BRONCHITIS': {
    title: 'CDC Chest Cold Acute Bronchitis Basics',
    locator: 'Symptoms; consulted 2026-12-03',
    url: 'https://www.cdc.gov/acute-bronchitis/about/index.html',
  },
  'WHO-TB': {
    title: 'WHO Tuberculosis fact sheet',
    locator: 'Symptoms; consulted 2026-12-03',
    url: 'https://www.who.int/news-room/fact-sheets/detail/tuberculosis',
  },
  'WHO-BP': {
    title: 'WHO Hypertension fact sheet',
    locator: 'Symptoms and diagnosis; consulted 2026-12-03',
    url: 'https://www.who.int/news-room/fact-sheets/detail/hypertension',
  },
  'NIDDK-STONE': {
    title: 'NIDDK Symptoms and Causes of Kidney Stones',
    locator: 'Symptoms; consulted 2026-12-03',
    url: 'https://www.niddk.nih.gov/health-information/urologic-diseases/kidney-stones/symptoms-causes',
  },
} as const;
export const PILOT_ROUTING_RULES: PilotRoutingRule[] = [
  {
    symptomCode: 'SYM_COUGH_CHEST',
    symptomName: 'Ho có đờm kèm tức ngực',
    targetDeptCode: 'P.105',
    priorityWeight: 1,
    sourceIds: ['MED-BRONCHITIS', 'CDC-BRONCHITIS'],
    diseaseIds: ['PILOT-BRONCHITIS'],
    contraindicationTags: ['PREGNANCY'],
  },
  {
    symptomCode: 'SYM_PROLONGED_COUGH',
    symptomName: 'Ho kéo dài, có thể kèm sốt nhẹ, sút cân hoặc ra mồ hôi đêm',
    targetDeptCode: 'P.105',
    priorityWeight: 2,
    sourceIds: ['MED-TB', 'WHO-TB'],
    diseaseIds: ['PILOT-TB'],
  },
  {
    symptomCode: 'SYM_BP_RECHECK',
    symptomName: 'Đã ghi nhận huyết áp tăng hoặc có tiền sử, cần kiểm tra lại',
    targetDeptCode: 'P.103',
    priorityWeight: 1,
    sourceIds: ['MED-BP', 'WHO-BP'],
    diseaseIds: ['PILOT-HYPERTENSION'],
  },
  {
    symptomCode: 'SYM_DYSURIA',
    symptomName: 'Tiểu buốt và tiểu nhiều lần',
    targetDeptCode: 'P.106',
    priorityWeight: 1,
    sourceIds: ['NIDDK-STONE'],
    diseaseIds: ['PILOT-STONE'],
  },
  {
    symptomCode: 'SYM_FLANK_PAIN',
    symptomName: 'Đau vùng hông lưng',
    targetDeptCode: 'P.106',
    priorityWeight: 2,
    sourceIds: ['MED-STONE', 'NIDDK-STONE'],
    diseaseIds: ['PILOT-STONE'],
  },
  {
    symptomCode: 'SYM_HEMATURIA',
    symptomName: 'Nước tiểu có máu hoặc đổi màu hồng, đỏ',
    targetDeptCode: 'P.106',
    priorityWeight: 2,
    sourceIds: ['NIDDK-STONE'],
    diseaseIds: ['PILOT-STONE'],
  },
];
