# Chuẩn hóa mapping 4 bệnh và 3 chuyên khoa

> Cập nhật keyword cùng ngày: đã nối hiển thị và xác minh keyword trên Nurse trong code cục bộ; xem [hành vi hiện tại](nurse-keyword-review.md). Các đoạn mô tả chưa tích hợp keyword bên dưới giữ lịch sử của đợt mapping đầu tiên.
> Phiên bản pilot-routing-v1, ngày 03/12/2026. Phạm vi đã chốt: Viêm phế quản cấp và Lao phổi thuộc Hô hấp, Tăng huyết áp thuộc Tim mạch, Sỏi tiết niệu thuộc Thận–Tiết niệu. Dataset và quy tắc kỹ thuật đã có, chưa được coi là bộ chẩn đoán hoặc đã thẩm định lâm sàng.

## Ma trận nghiệp vụ

| Bệnh trong pilot  | Đầu vào có thể chọn để thử                                                  | Gợi ý ban đầu                   | Điều cần phân biệt                                                                                    |
| ----------------- | --------------------------------------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Viêm phế quản cấp | SYM_COUGH_CHEST, lý do ho có đờm/tức ngực                                   | P.105 Phòng khám Hô hấp         | Triệu chứng giao nhau với nhiều bệnh; không kết luận viêm phế quản từ mã này                          |
| Lao phổi          | SYM_PROLONGED_COUGH, ghi thời gian ho kéo dài và dữ liệu đi kèm             | P.105 Phòng khám Hô hấp         | Không suy “chắc chắn lao”; các dấu hiệu cảnh báo cần nhân viên đánh giá riêng                         |
| Tăng huyết áp     | SYM_BP_RECHECK, lý do đã có ghi nhận huyết áp tăng/tiền sử cần kiểm tra lại | P.103 Phòng khám Tim mạch       | Đây là lý do tái kiểm tra, không phải cảm giác triệu chứng; không suy bệnh từ đau đầu hoặc một lần đo |
| Sỏi tiết niệu     | SYM_FLANK_PAIN và/hoặc SYM_HEMATURIA, SYM_DYSURIA                           | P.106 Phòng khám Thận–Tiết niệu | Tiểu buốt/đau hông lưng không đặc hiệu cho sỏi; cần bác sĩ khám xác định                              |

Nguồn y khoa hỗ trợ nhận diện biểu hiện và giới hạn của gợi ý. Việc gán mã P.103/P.105/P.106 là cấu hình của đồ án; các nguồn không xác nhận mã phòng hoặc phác đồ vận hành này. Trọng số 1/2 là thứ tự cấu hình trong prototype, không phải thang mức độ bệnh được thẩm định.

## Quy tắc chạy

- Mapping dùng mã danh mục đã chọn, không có NLP để tự đọc và suy bệnh từ lý do/diễn biến tự do. Ghi thời gian và dấu hiệu bổ sung để Nurse xem trực tiếp.
- Chỉ xét phòng CONSULTATION đang hoạt động, không lưu trữ. Không đưa Patient thẳng vào Lab. CLS chỉ do Doctor tạo sau khi khám.
- Hai mã hô hấp cùng khớp vẫn là một chuyên khoa, không phải hai chặng khám. Nhiều chuyên khoa cùng khớp thì REVIEW_REQUIRED, không tự chọn theo thứ tự chữ hoặc trọng số; Nurse xác minh và ghi lý do.
- Red flag được giữ riêng và ưu tiên yêu cầu đánh giá; không tính là bệnh thứ năm trong pilot.
- Không triệu chứng, không mã phù hợp, hoặc phòng không nhận thì INSUFFICIENT_DATA. Nurse có thể chọn có lý do sau khi đối chiếu. Không tự gợi ý mặc định.
- Với Patient tái khám tăng huyết áp chọn “không có triệu chứng”, giữ nguyên bản khai đó; Nurse chọn phòng có lý do nếu không chọn được mã ngữ cảnh. Không bắt Patient khai có triệu chứng giả để đạt gợi ý.
- Evidence trả rule/mã/phòng và sourceIds của dữ liệu pilot đúng đích. Nếu Admin thay cấu hình sang đích khác, không gán nguồn pilot cho đích tùy chỉnh đó.

## Nguồn đã đối chiếu

Giáo trình là tệp Bệnh học Nội khoa tập 1 do người dùng cung cấp. Locator dưới đây là **trang in**, không phải chỉ số trang PDF. Đã đọc các ảnh trang tương ứng, không sao chép toàn văn sách.

- MED-BRONCHITIS: chương Hô hấp, trang in 10–11, mục triệu chứng và chẩn đoán phân biệt. [CDC Acute Bronchitis](https://www.cdc.gov/acute-bronchitis/about/index.html) đối chiếu biểu hiện ho có/không đờm và giới hạn phân biệt.
- MED-TB: chương Hô hấp, trang in 91–92, mục 4.1–4.2. [WHO Tuberculosis](https://www.who.int/news-room/fact-sheets/detail/tuberculosis) đối chiếu ho kéo dài và các biểu hiện đi kèm.
- MED-BP: chương Tim mạch, trang in 201 và 207. [WHO Hypertension](https://www.who.int/news-room/fact-sheets/detail/hypertension) nhấn mạnh nhiều người không có triệu chứng và cần đo huyết áp để đánh giá, không dựa riêng cảm giác đau đầu.
- MED-STONE: chương Thận–Tiết niệu, trang in 460, mục 3.1. [NIDDK Kidney Stones](https://www.niddk.nih.gov/health-information/urologic-diseases/kidney-stones/symptoms-causes) đối chiếu đau hông lưng, tiểu máu và đau khi tiểu.

Ngày đối chiếu nguồn web 03/12/2026. Bộ mã/nguồn trong `src/triage/pilot-mapping.ts`; 16 ca kỳ vọng cố định trong `test/fixtures/pilot-mapping-v1.json`; test tại `src/triage/pilot-mapping.spec.ts`. 16/16 ca đạt là kiểm tính đúng phần mềm theo fixture, không là độ chính xác chẩn đoán trên người bệnh.

## Dữ liệu và rollout

Migration `1792260000000-PilotConsultationMapping.ts` giữ ID hai rule cũ SYM_COUGH_CHEST/SYM_DYSURIA, đổi từ trạm CLS sang phòng khám phù hợp, thêm bốn rule còn thiếu. Không sửa Visit/bản khai/sinh hiệu/kết quả/đơn. Không chạy lại seed tài khoản để cài mapping.

Migration kiểm tra đủ ba phòng CONSULTATION nhưng không tự mở phòng hoặc tạo lịch. Rule do Admin tùy chỉnh được giữ, không ghi đè chỉ vì trùng mã. Mỗi thay đổi có audit SYSTEM chứa snapshot trước/sau và nguồn. Rollback từ chối nếu dữ liệu đã đổi sau rollout; có audit bù và giữ audit gốc. PostgreSQL tạm đạt 8 kiểm tra gồm chạy lặp và down/up.

Neon đã áp dụng migration ngày 03/12/2026, có 6 audit: thêm 4, sửa 2, không xung đột rule tùy chỉnh. Cả ba phòng đích đang hoạt động và không lưu trữ tại thời điểm kiểm. Số lượng users/visits/tickets/steps/orders/results/departments/schedules trước/sau giữ nguyên. Backup được kiểm danh mục archive và hash; chưa thực hiện phục hồi toàn bộ backup.

Đợt này không tự xếp lịch: tại lúc rollout ngày 03/12 ca sáng, ba phòng pilot chưa có lịch bác sĩ. Bạn cần tạo lịch đúng ngày/ca trước khi thử phân phòng. Thay đổi code vẫn cục bộ trên codex/fix-clinical-queue-20261203; DB mapping đã cập nhật nhưng API/UI phải được khởi động lại hoặc triển khai bản code mới để nhận hết cách xử lý.

## Bằng chứng đánh giá ETA

Xem `docs/testing/results/pilot-mapping-eta-v1/REPORT.md` và JSON cùng thư mục trong repo API. Đã chạy 3.000 snapshot mô phỏng độc lập, 5 kịch bản × 3 trạm × 200 mẫu, cùng seed chạy lại ra cùng summary.

| Kịch bản thời lượng biến động       | MAE phút | P90 sai số tuyệt đối phút | Cỡ mẫu |
| ----------------------------------- | -------- | ------------------------- | ------ |
| Reception 2 quầy, trung bình 5 phút | 0,88     | 2,04                      | 200    |
| Nurse 2 trạm, trung bình 7 phút     | 1,38     | 2,99                      | 200    |
| Doctor 1 vị trí, trung bình 12 phút | 3,58     | 8,19                      | 200    |

Đây là dữ liệu giả có kiểm soát, không phải kết quả người dùng thật. Kịch bản thời lượng cố định MAE bằng 0 chỉ chứng minh tính đúng trong giả định đó. Kịch bản quá thời lượng phục vụ nhưng chưa có tín hiệu giải phóng có thể không dự báo được; không gán sai số 0. Bộ mô phỏng có 1.975/3.000 snapshot có dự báo, 1.025 chưa có; xem coverage và mẫu bị giới hạn ca cùng sai số. Test service còn phát hiện/sửa ETA sảnh vượt giờ ca của quầy.

Đọc tổng hợp Neon hiện có: 2 chu kỳ sảnh có cặp dự báo–thực tế, MAE 6,32 phút, P90 11,07 phút. Đây là dữ liệu lịch sử ít mẫu, có thể thuộc phiên bản/cách test trước, không phải đánh giá riêng code mới. Không tuyên bố ETA toàn hệ thống đạt độ chính xác từ hai cặp này. Nurse/Doctor chưa có chuỗi snapshot dự báo bền vững đủ để tính MAE thực từ DB hiện tại.

## Thu thập khi chạy E2E

Dùng mẫu `docs/testing/eta-observation-template.json`. Ghi subjectKey dạng QA-P01, chặng reception/nurse/doctor, queueCycle, calculatedAt, estimatedStartAt nullable và actualStartedAt. Mỗi lần refresh cần ghi đúng snapshot; sau khi bắt đầu, điền cùng actualStartedAt cho các snapshot của chu kỳ đó. Tạm hoãn/quay lại tạo queueCycle khác, không trộn các hàng đợi.

Chạy `node tools/evaluate-eta-observations.mjs observations.json summary.json`. Công cụ chọn dự báo cuối trước lúc phục vụ, loại dự báo sau khi đã biết thời điểm thực tế, giữ dự báo null thay vì chọn bản cũ đẹp hơn, tính MAE/P90/bias/coverage theo chặng. Đạt 4 test cho các nhánh này. Không ghi tên, CCCD, mật khẩu hoặc OTP trong file đo.

Chưa chốt ngưỡng MAE chấp nhận, chưa chứng minh giảm 20% thời gian chờ, chưa đánh giá tối ưu CLS nhiều bước hoặc hiệu năng người dùng thật. Đây là bước chuẩn bị để bạn chạy lại khám có CLS và thu dữ liệu.

## Bổ sung đặc tả keyword

Đã chuẩn hóa [từ điển keyword và luật v1](keyword-rules-v1.md), gồm nhận diện nguyên tử, phủ định, mâu thuẫn và giới hạn. Có module/test độc lập; chưa nối vào API/UI hoặc thay mapping đang chạy. Quy tắc chỉ dựa trên mã danh mục ở trên vẫn là hiện trạng vận hành.
