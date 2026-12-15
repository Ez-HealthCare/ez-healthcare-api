# Điều dưỡng xác minh đề xuất keyword trước khi phân phòng

Ngày 03/12/2026. Trạng thái: đã nối code API và UI cục bộ; chưa triển khai dịch vụ host, chưa chạy E2E đăng nhập nhiều vai trò trên Neon. Không có migration, không cập nhật dữ liệu Neon trong đợt này.

## Hành vi đã triển khai

- Phiếu sàng lọc hiển thị đề xuất từ **bản đã lưu**, gồm nhận diện tiếng Việt, mệnh đề gốc, khẳng định/phủ định/cần hỏi lại, nguồn Patient/Nurse và revision. Điều dưỡng vẫn đọc nguyên văn; không dùng keyword để tự chẩn đoán.
- Cả bản tự khai và phần Điều dưỡng bổ sung được giữ riêng, kể cả khi không khớp nhau. Keyword không tự thêm mã triệu chứng ghép. Các biến thể “đờm/đàm/đòm” cùng nhận diện được gộp khi hiển thị.
- Chuyên khoa ứng viên lấy qua mapping Admin hiện tại. Chỉ hiển thị đích CONSULTATION đang hoạt động, không lưu trữ; không đưa thẳng vào phòng xét nghiệm. Không tự tạo hoặc mở phòng, xếp lịch hay đổi mức ưu tiên/ETA.
- Khi keyword và mã xác minh hướng tới nhiều chuyên khoa, có phủ định mâu thuẫn, thông tin cần đánh giá hoặc mapping không khả dụng, không tự chọn một phòng khám thường. Điều dưỡng đối chiếu trực tiếp và ghi lý do chọn phòng.
- Nếu chưa có mã danh mục mô tả đúng, Điều dưỡng có thể xác minh triệu chứng bằng văn bản, không phải chọn sai “Ho có đờm kèm tức ngực” chỉ để lưu “Ho nhiều”. Xác nhận văn bản bị bỏ khi sửa lý do khám, ghi chú, danh sách mã hoặc lựa chọn không triệu chứng; sửa số đo không xóa xác nhận văn bản. Patient không có quyền gửi cờ này để bỏ điều kiện hoàn tất bản khai.
- Hoàn tất sàng lọc vẫn cần lý do khám, triệu chứng/mô tả đã xác minh hoặc không triệu chứng, cùng đủ sáu số đo hợp lệ. Xác minh văn bản được lưu trong nurseDeclaration JSON và audit RECORD_INTAKE; không ghi đè patientDeclaration.
- Popup phân phòng có ô “Tôi đã đối chiếu…” nếu có bằng chứng keyword, kể cả bằng chứng phủ định. Khi không nhận diện keyword, không bắt xác nhận keyword; các điều kiện phân phòng hiện có vẫn áp dụng.
- Token xác nhận gắn với Visit, cả hai bản khai, phiên bản từ điển và cấu hình mapping. API tính lại trong transaction khi phân phòng: chưa tích xác nhận → 400; token cũ → 409. Không tạo vé/đổi trạng thái khi các bước này thất bại. Một lần xác nhận không áp dụng sang bệnh nhân hoặc bản khai khác.
- Audit ASSIGN_CLINIC có người thực hiện, token, phiên bản, ruleId/finding/assertion/nguồn/revision, lý do chọn và phòng. Phần audit keyword không chép thêm nguyên văn sức khỏe vào log.
- Nếu phân phòng lỗi, giữ phòng và lý do đã nhập, bỏ xác nhận và yêu cầu tải lại đề xuất trước khi thử tiếp. Cập nhật đề xuất thành công vẫn cần tích lại; đổi phòng cũng bỏ xác nhận trước đó.
- Popup giới hạn theo chiều cao viewport: tiêu đề và hành động giữ trong màn hình; bằng chứng cuộn trong nội dung. Font Be Vietnam Pro và token màu/khoảng cách hiện có. Đã kiểm viewport desktop 1366 và mobile 390.

## Cách test thủ công

1. Khởi động lại API và dashboard bằng code mới. Đảm bảo ba phòng pilot hoạt động, có lịch bác sĩ trong đúng ca và còn suất. Không cần chạy migration/seed keyword.
2. Patient lấy số, nhập “Ho có đòm, ho nhiều, rát cổ”, lưu nháp hoặc hoàn tất theo điều kiện form hiện tại. Reception xác minh và chuyển sàng lọc; Điều dưỡng bắt đầu sàng lọc.
3. Mở phiếu, kiểm tra khối “Đề xuất từ nội dung bản khai”: có bằng chứng gốc, nguồn Patient, ứng viên Hô hấp; không tự xuất hiện tức ngực hay chẩn đoán bệnh.
4. Điều dưỡng bổ sung/xác minh thông tin. Nếu không có mã đúng, để mã rỗng và tích xác minh mô tả bằng văn bản. Nhập đủ sáu số đo, lưu sàng lọc. Bản Patient phải giữ nguyên.
5. Ở popup, chọn phòng và ghi lý do khi chọn thủ công. Chưa tích xác nhận keyword thì nút phân phòng chưa cho gửi. Tích xác nhận, bấm một lần: chỉ có một vé phòng và chuyển sang CLINIC_WAITING.
6. Thử câu “Không ho; tiểu buốt”: ho hiển thị phủ định; ứng viên từ tiểu buốt. Thử “Ho nhiều; tiểu buốt” hoặc mã ho + văn bản “Không ho”: hiển thị cần xem xét, không tự chốt phòng.
7. Trong lúc popup mở, thay revision/cấu hình ở phiên khác: lần gửi token cũ bị từ chối. Phòng/lý do không mất; tải lại và xác minh lại mới gửi tiếp. Không sửa trực tiếp DB thật chỉ để tạo lỗi; có thể dùng môi trường QA hoặc mock.
8. Ngắt mạng khi tải lại: nút phân phòng không gửi với dữ liệu thiếu, giữ lý do, có thể thử lại. Đóng/mở popup cho người khác không giữ tick cũ. Trên mobile kiểm không tràn ngang, đọc hết bằng chứng và bấm được hành động.

## Hợp đồng kỹ thuật và phạm vi

GET /visits/:id/recommendation trả thêm keywordReview gồm version, token, required, evidence, candidates, reviewReasons và status. Status keyword là SUGGESTION_AVAILABLE/REVIEW_REQUIRED/INSUFFICIENT_DATA, khác RECOMMENDED của bộ mã đã chọn. Keyword không tự tạo mã SYM.

POST /visits/:id/assign-clinic nhận thêm keywordReviewConfirmed và keywordReviewToken. Token kiểm trong transaction, tham gia fingerprint idempotency; xác nhận ghi chung audit với bàn giao. API/UI cần cập nhật cùng nhau: UI mới chặn xác nhận nếu API chưa trả hợp đồng mới; UI cũ không thể bỏ qua kiểm tra của API mới khi có keyword.

POST /visits/:id/intake nhận freeTextSymptomsVerified và patientNote; quyền endpoint Nurse giữ nguyên. Đây là xác minh của nhân viên, không phải kết quả NLP. isIntakeReady đối chiếu cùng điều kiện với lúc lưu để ca có văn bản hợp lệ không mắc kẹt trong hàng đợi.

Tệp API chính: src/visit/keyword-review.ts, visit-symptoms.service.ts, reception.service.ts, symptom-workflow.ts, intake-readiness.ts và DTO tương ứng. UI: components/clinical/keyword-review.tsx, nurse-symptoms.tsx, staff-clinical-panel.tsx, services/clinical.service.ts và lib/types/clinical.ts.

## Bằng chứng kiểm thử

- Toàn bộ API: 550/550 test, 24 suite đạt; build API đạt. Gồm từ điển v1, snapshot thay đổi/bị dùng chéo Visit, mapping Admin đổi, phòng đóng/lưu trữ/Lab, phủ định khác mã, văn bản không có mã, và chặn cấp vé trước xác minh.
- Dashboard unit/contract: 77/77 đạt. Kiểm tra type/lint các file UI thay đổi đạt; build production Next.js 16.4.6 đạt.
- Chrome: **5/5 ca đạt**, dùng component thực, API giả lập: test desktop/mobile, gửi kèm token, chống gửi lặp, token cũ, lỗi tải/thử lại, không mất lý do và form xác minh văn bản/số đo. Đây là kiểm thử UI có mock, không phải E2E trên Neon.

Giới hạn: từ điển tất định chưa hiểu mọi câu tiếng Việt; hiển thị đề xuất không thay thế đánh giá của Điều dưỡng/Bác sĩ. Chưa đánh giá precision/recall từ người bệnh thật; chưa bật tự điền triệu chứng cho Patient, tự phân phòng hoặc chỉ định CLS.
