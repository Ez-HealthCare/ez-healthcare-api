export const DEPARTMENT_NAMES_VI: Record<string, string> = {
  'Main Reception & Check-in Hall': 'Khu tiếp nhận và đăng ký khám',
  'General Internal Medicine Clinic': 'Phòng khám Nội tổng quát',
  'Cardiology Consultation Clinic': 'Phòng khám Tim mạch',
  'Abdominal Ultrasound Imaging': 'Phòng siêu âm bụng',
  'Pulmonology Consultation Clinic': 'Phòng khám Hô hấp',
  'Nephrology & Urology Clinic': 'Phòng khám Thận - Tiết niệu',
  'Geriatrics Consultation Clinic': 'Phòng khám Lão khoa',
  'General Surgery Consultation Clinic': 'Phòng khám Ngoại tổng quát',
  'Hematology & Blood Laboratory': 'Phòng xét nghiệm Huyết học',
  'Urinalysis Laboratory': 'Phòng xét nghiệm nước tiểu',
  'Chest X-Ray Imaging Suite': 'Phòng chụp X-quang ngực',
  'Emergency Resuscitation Unit (STAT)': 'Phòng hồi sức cấp cứu',
};

export function vietnameseDepartmentName(name: string): string {
  return DEPARTMENT_NAMES_VI[name] ?? name;
}
