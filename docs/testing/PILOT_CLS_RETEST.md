# Chạy lại khám có CLS với mapping pilot v1

Ngày 03/12/2026. Mapping đã được cài trên Neon; các bước bên dưới là checklist chưa chạy, không phải biên bản đạt E2E. Dùng bệnh nhân giả và trình duyệt riêng cho từng vai trò.

## Chuẩn bị

- [ ] Khởi động lại API/frontend với code codex/fix-clinical-queue-20261203 và .env Neon hiện tại; không chạy lại seed/reset hoặc migration đã áp dụng.
- [ ] Admin kiểm P.103, P.105, P.106 là phòng khám hoạt động; P.201/P.104/P.203 theo kịch bản là LABORATORY hoạt động. Không thay phòng có việc tồn để ép test.
- [ ] Tạo lịch bác sĩ đúng ngày/ca cho phòng cần thử; xếp quầy Reception nếu bật chế độ quầy. Tại lần rollout ca sáng 03/12 ba phòng pilot chưa có lịch, đây là điều kiện cần bổ sung.
- [ ] Có sáu vai trò hoạt động; kiểm Lab vào đúng worklist. Không dùng mật khẩu cũ chỉ vì có trong tài liệu lịch sử.

## Bộ Patient giả để chọn

| Case   | Khai mã                           | Phòng kỳ vọng | Nội dung ghi bổ sung                                                                                                                  |
| ------ | --------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| QA-P01 | SYM_COUGH_CHEST                   | P.105         | Ho có đờm 4 ngày, dữ liệu giả                                                                                                         |
| QA-P02 | SYM_PROLONGED_COUGH               | P.105         | Ho kéo dài 3 tuần và thông tin giả đi kèm, không ghi là đã chẩn đoán lao                                                              |
| QA-P03 | SYM_BP_RECHECK                    | P.103         | Đã có ghi nhận huyết áp tăng, đến kiểm tra lại; nếu chọn không triệu chứng thì Nurse chọn phòng có lý do thay vì khai triệu chứng giả |
| QA-P04 | SYM_FLANK_PAIN và SYM_HEMATURIA   | P.106         | Đau hông lưng/tiểu đổi màu, dữ liệu giả                                                                                               |
| QA-P05 | SYM_COUGH_CHEST và SYM_BP_RECHECK | Không tự chọn | REVIEW_REQUIRED, Nurse xác minh và chọn có lý do                                                                                      |

Mã được chọn mới tạo căn cứ mapping, không có NLP tự suy từ nội dung tự do. Các ca này không là hướng dẫn chẩn đoán hoặc điều trị.

## Luồng một CLS trước

1. Patient hoàn tất hồ sơ giả, xác nhận có mặt và lấy số. Khai theo QA-P01 hoặc QA-P04, lưu nháp/hoàn tất; ghi VisitId và số sảnh.
2. Reception gọi → bắt đầu xác minh → đối chiếu → xác nhận. Vé sảnh hoàn tất, Nurse nhận đúng lượt. Ghi ETA và thời điểm thực bắt đầu xác minh.
3. Nurse bắt đầu, kiểm bản Patient, bổ sung riêng, lưu sáu giá trị sinh hiệu giả phù hợp cho kiểm thử thông thường. Không dùng ca có red flag để thử luồng thường. Kiểm gợi ý P.105 hoặc P.106, xác nhận đúng phòng có lịch.
4. Patient xác nhận đến phòng nếu được yêu cầu. Doctor gọi/nhận khám, kiểm đúng dữ liệu. Bác sĩ thực hiện thao tác chỉ định **một CLS QA**, ví dụ P.201 đang hoạt động, để kiểm chuỗi dữ liệu. Đây là lựa chọn kiểm thử kỹ thuật, không phải xét nghiệm bắt buộc cho mọi bệnh pilot và không do mapping tự tạo.
5. Lab thấy đúng Visit/Step, nhập kết quả giả, thử lưu/hoàn tất và kiểm không nhân đôi khi gửi lặp. Bước hoàn tất chỉ đọc.
6. Doctor xem kết quả, nhận khám lại và nhập kết luận/đơn giả theo form; Patient xem đúng hồ sơ COMPLETED sau reload. Không tạo Visit mới để xem kết quả.
7. Ghi cả lần lỗi/thử lại, giữ nháp, cập nhật hai phía bàn giao và ETA. File đo chỉ dùng mã QA, không ghi thông tin định danh.

## CLS nhiều bước sau khi một CLS đạt

Với kịch bản QA có P.104 và P.203, kiểm prerequisite đang được cấu hình trong code và bước quay lại Doctor. Quan hệ P.104 trước P.203 hiện là giả định nghiệp vụ của đồ án; không dùng nó như quy tắc y khoa cho mọi loại siêu âm/xét nghiệm thực tế. Chưa có bằng chứng bộ optimizer giảm chờ nhiều bước đã đạt.

## Kết quả cần gửi lại

| Mục                                                          | Điền |
| ------------------------------------------------------------ | ---- |
| Case, ngày/giờ, ca                                           |      |
| VisitId giả, số sảnh, số phòng, StepId                       |      |
| Mapping kỳ vọng/thực tế                                      |      |
| Bàn giao Reception → Nurse → Doctor → Lab → Doctor → Patient |      |
| ETA các snapshot và actualStartedAt theo chặng               |      |
| Pass/Fail/Blocked và ảnh hoặc lỗi đã che dữ liệu             |      |

Nếu thiếu lịch, phòng tạm dừng hoặc hết quota, ghi Blocked/lỗi điều kiện đúng; không nới guard. Quota ca/phòng vẫn là quyết định mở, chưa thay đổi trong đợt mapping/ETA.
