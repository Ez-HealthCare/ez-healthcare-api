# Từ điển keyword và luật gợi ý chuyên khoa

> Cập nhật tích hợp 03/12/2026: đã nối API/UI Nurse và xác minh snapshot trước phân phòng. Xem [bản triển khai hiện tại](nurse-keyword-review.md). Các mô tả “chưa tích hợp” bên dưới ghi nhận trạng thái lúc tạo đặc tả v1, không phải hiện trạng mới.
> Phiên bản **pilot-keywords-v1**, ngày **03/12/2026**. Phạm vi: 4 bệnh/3 chuyên khoa đã thống nhất. Đây là bản chuẩn hóa kỹ thuật có kiểm thử, chưa phải bộ luật được thẩm định lâm sàng.

## 1. Trạng thái và mục tiêu

Người dùng đã yêu cầu thêm keyword và luật rõ ràng để hỗ trợ gợi ý phòng khám. Bản này quy định cách giải thích văn bản, bảo toàn bản khai, xử lý phủ định và bàn giao cho Điều dưỡng. Bộ từ điển không xác định người bệnh mắc một trong bốn bệnh pilot.

**Hiện trạng đã xác minh:** API vận hành vẫn lấy mã triệu chứng do người dùng/Điều dưỡng chọn để chạy `recommendSymptoms`. Bộ nhận diện mới là hàm độc lập `analyzePilotKeywords`, có từ điển, bằng chứng và test; chưa nối vào API/UI, chưa chạy migration keyword trên Neon. Không diễn giải kết quả test kỹ thuật thành đã bật tính năng trên web.

## 2. Từ điển có định danh ổn định

| Mã luật       | Nhận diện nguyên tử                                               | Cụm từ được hỗ trợ                                                                  | Chuyên khoa ứng viên | Loại bằng chứng |
| ------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------- | -------------------- | --------------- |
| KW-RESP-01    | Ho (`COUGH`)                                                      | ho nhiều; ho khan; ho liên tục; ho dai dẳng                                         | P.105                | DIRECT          |
| KW-RESP-02    | Ho có đờm (`PRODUCTIVE_COUGH`)                                    | ho có đờm; ho có đàm; ho có đòm; ho khạc đờm; ho ra đờm                             | P.105                | DIRECT          |
| KW-RESP-03    | Ho kéo dài (`PROLONGED_COUGH`)                                    | ho kéo dài; ho lâu ngày                                                             | P.105                | DIRECT          |
| KW-RESP-04    | Đau hoặc rát họng (`THROAT_IRRITATION`)                           | rát cổ; rát họng; đau họng; đau cổ họng                                             | P.105                | SUPPORTING      |
| KW-CARD-01    | Kiểm tra hoặc tái khám huyết áp (`BP_FOLLOWUP`)                   | tái khám huyết áp; kiểm tra huyết áp; đo lại huyết áp; tái khám tăng huyết áp       | P.103                | CONTEXT         |
| KW-CARD-02    | Người bệnh khai tiền sử tăng huyết áp (`BP_HISTORY`)              | tiền sử tăng huyết áp; đã được chẩn đoán tăng huyết áp; đang điều trị tăng huyết áp | P.103                | CONTEXT         |
| KW-URO-01     | Đau hoặc buốt khi tiểu (`DYSURIA`)                                | tiểu buốt; đái buốt; đau khi tiểu; đau khi đi tiểu                                  | P.106                | DIRECT          |
| KW-URO-02     | Tiểu nhiều lần (`URINARY_FREQUENCY`)                              | tiểu nhiều lần; đái nhiều lần; tiểu lắt nhắt                                        | P.106                | DIRECT          |
| KW-URO-03     | Người bệnh khai nước tiểu có máu (`HEMATURIA`)                    | tiểu ra máu; đái ra máu; nước tiểu có máu; tiểu máu                                 | P.106                | DIRECT          |
| KW-URO-04     | Đau vùng hông lưng (`FLANK_PAIN`)                                 | đau hông lưng; đau vùng hông lưng; đau vùng mạn sườn                                | P.106                | DIRECT          |
| KW-GENERAL-01 | Thông tin chưa đủ để gợi ý chuyên khoa (`NONSPECIFIC`)            | đau đầu; chóng mặt; mệt mỏi; đau lưng; ho; tiểu nhiều                               | Không chọn phòng     | SUPPORTING      |
| KW-REVIEW-01  | Thông tin cần nhân viên y tế đánh giá trực tiếp (`URGENT_REVIEW`) | khó thở; đau ngực; tức ngực; ho ra máu; ngất xỉu; co giật                           | Không chọn phòng     | REVIEW          |

**DIRECT:** đủ tạo ứng viên chuyên khoa trong pilot nếu câu khẳng định, không có xung đột. **CONTEXT:** lý do kiểm tra/tiền sử do người bệnh tự khai, không phải khẳng định có triệu chứng hiện tại. **SUPPORTING:** thông tin phụ hoặc chưa đặc hiệu, không tự chọn phòng. **REVIEW:** yêu cầu nhân viên kiểm tra trực tiếp; không tự gán mức cấp cứu, không tự chuyển P.001.

P.105 = Phòng khám Hô hấp; P.103 = Phòng khám Tim mạch; P.106 = Phòng khám Thận–Tiết niệu. Mã phòng là cấu hình hiện tại của pilot. Khi tích hợp, phải đối chiếu danh mục thực tế, loại CONSULTATION, trạng thái hoạt động/lưu trữ; mã ứng viên từ keyword không chứng minh phòng sẵn sàng tiếp nhận.

“Ho dai dẳng” ở nhóm Ho, không tự tính thời lượng. “Ho kéo dài/ho lâu ngày” là cách người bệnh mô tả; không tự gán số ngày hoặc kết luận lao. “Tiểu nhiều” không tự đổi thành “tiểu nhiều lần”. Rát họng đơn độc chưa tự chọn Hô hấp; kết hợp “ho nhiều, rát cổ” có ứng viên P.105 từ bằng chứng ho.

## 3. Luật diễn giải — thứ tự áp dụng

| Mã       | Quy tắc                                                                                                     | Kết quả/ngoại lệ                                                                           |
| -------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| BR-KW-01 | Giữ nguyên văn bản gốc; chuẩn hóa bản tra cứu bằng Unicode NFD, bỏ dấu, đ→d, chữ thường và khoảng trắng     | Không sửa bệnh án hoặc bản khai bằng bản bỏ dấu                                            |
| BR-KW-02 | Chỉ khớp cụm từ nằm trong danh sách, theo ranh giới từ                                                      | Có thể nhận “HO CO DAM”; không dùng khoảng cách ký tự để đoán mọi lỗi gõ                   |
| BR-KW-03 | Ưu tiên cụm cụ thể hơn trong cùng câu                                                                       | “Ho có đờm” giữ PRODUCTIVE_COUGH; không phát sinh tức ngực hoặc tự mã SYM_COUGH_CHEST      |
| BR-KW-04 | Xét riêng lý do khám và ghi chú; chia mệnh đề theo dấu câu, “nhưng/nhung”, “tuy nhiên/tuy nhien”            | Không để phủ định từ lý do khám lan sang ghi chú                                           |
| BR-KW-05 | Phủ định rõ nằm trước cụm từ: không/chưa/phủ nhận                                                           | Lưu bằng chứng NEGATED, không lấy làm ứng viên                                             |
| BR-KW-06 | Phủ định phối hợp nhiều ý, phủ định kép, “không chỉ”, “không giảm”, “chưa hết”, phủ định đứng sau biểu hiện | VERIFY và REVIEW_REQUIRED, không đoán phạm vi phủ định                                     |
| BR-KW-07 | Chủ thể người thân, câu nghi ngờ, thông tin cũ không phải ngữ cảnh tái khám                                 | VERIFY; không đưa triệu chứng của người thân vào bản người bệnh                            |
| BR-KW-08 | Cùng nhận diện có khẳng định và phủ định; riêng “không ho” mâu thuẫn với nhóm ho khẳng định                 | CONTRADICTORY_FINDING; Điều dưỡng hỏi lại                                                  |
| BR-KW-09 | Đánh dấu không có triệu chứng nhưng văn bản có biểu hiện hiện tại                                           | NO_SYMPTOM_CONFLICT; không tự bỏ checkbox hoặc xóa đoạn văn                                |
| BR-KW-10 | Không có triệu chứng nhưng tái khám/kiểm tra huyết áp rõ ràng                                               | Có thể giữ ứng viên theo CONTEXT; không biến tiền sử thành triệu chứng hiện tại            |
| BR-KW-11 | Nhiều keyword cùng chuyên khoa                                                                              | Gộp phòng ứng viên, giữ các bằng chứng riêng; không cộng keyword để nâng mức ưu tiên       |
| BR-KW-12 | Có từ hai chuyên khoa, thông tin cần xem trực tiếp hoặc ngữ cảnh chưa chắc                                  | REVIEW_REQUIRED; suggestedDepartmentCode=null, giữ ứng viên để Điều dưỡng đối chiếu        |
| BR-KW-13 | Không có bằng chứng DIRECT/CONTEXT đủ điều kiện                                                             | INSUFFICIENT_DATA; không mặc định Hô hấp, Tim mạch hoặc Nội tổng quát                      |
| BR-KW-14 | Keyword không thay thế sinh hiệu, bản xác minh hoặc quyết định của Điều dưỡng                               | Không tự chuyển trạng thái, cấp số phòng, đặt CLS, điều chỉnh ETA hay mức ưu tiên hàng đợi |

Đây là bộ quy tắc tất định giới hạn, không phải bộ phân tích ngôn ngữ tiếng Việt tổng quát. V1 chưa hiểu mọi cách viết chủ thể, hồi phục, thời điểm, quan hệ giữa các mệnh đề. Không bảo đảm bắt hết câu cấp cứu. Mọi bản khai vẫn cần Điều dưỡng đọc và xác minh; bản nhận diện không có quyền bỏ qua bước đó.

### Những điều cố ý chưa suy diễn

- Không dùng “đau đầu/chóng mặt” hoặc một con số huyết áp để tự xác định tăng huyết áp.
- Không dùng ho, đờm, rát cổ để kết luận viêm phế quản hay lao phổi.
- Không đổi tiểu buốt/đau hông lưng thành kết luận sỏi tiết niệu.
- Không gán trọng số bệnh, xác suất hoặc nhãn “độ tin cậy 90%” khi chưa có dữ liệu đánh giá.
- Không đọc symptomOnset/symptomDuration thành ngưỡng ho kéo dài ở v1; lưu nguyên để nhân viên hỏi lại. Luật thời lượng phải được thiết kế và đánh giá riêng.

## 4. Hợp đồng đầu vào/đầu ra của bản kiểm thử

Đầu vào: chiefComplaint, patientNote, noCurrentSymptoms. Không đọc tên, tuổi hoặc CCCD để khớp keyword. Không gửi văn bản tới dịch vụ AI bên ngoài.

Đầu ra gồm version, evidence, candidateDepartmentCodes, reviewReasons, status và suggestedDepartmentCode nullable. Mỗi bằng chứng có ruleId, finding nguyên tử, label tiếng Việt, alias khớp, field nguồn, originalClause nguyên văn và assertion AFFIRMED/NEGATED/VERIFY.

Status SUGGESTION_AVAILABLE chỉ biểu thị có một chuyên khoa ứng viên từ văn bản trong bộ luật. Khác RECOMMENDED của engine đang vận hành: chưa kiểm danh mục phòng, cấu hình Admin, sinh hiệu, ca trực và suất tiếp nhận. Không trả một mã SYM thay người bệnh; không trả diagnosis.

## 5. Ví dụ để rà nghiệp vụ

| Văn bản                                    | Kết quả mong đợi                                                                |
| ------------------------------------------ | ------------------------------------------------------------------------------- |
| “Ho có đòm, ho nhiều, rát cổ”              | P.105 là ứng viên; bằng chứng ho có đờm/ho/rát họng, không tự thêm tức ngực     |
| “Không ho; tiểu buốt”                      | Phủ định ho; ứng viên P.106                                                     |
| “Không ho nhưng tiểu buốt”                 | Ứng viên P.106, tách hai mệnh đề                                                |
| “Không ho và tiểu buốt”                    | Cần hỏi lại phạm vi phủ định; không tự chọn phòng                               |
| “Mẹ tôi ho nhiều”                          | Thông tin người thân; VERIFY                                                    |
| “Ho nhiều; không ho”                       | Mâu thuẫn bản khai; REVIEW_REQUIRED                                             |
| “Ho nhiều không có đờm”                    | Không đoán phủ định nói về ho hay đờm; VERIFY trong bản v1                      |
| “Ho nhiều, tiểu buốt”                      | Hai chuyên khoa; Điều dưỡng xem xét và ghi lý do chọn                           |
| “Ho ra máu”                                | Yêu cầu nhân viên đánh giá trực tiếp; không tự kết luận lao hoặc kích hoạt STAT |
| “Tái khám huyết áp”, không có triệu chứng  | Giữ nguyên không triệu chứng, ngữ cảnh P.103                                    |
| “Đau đầu”, “rát cổ”, “đau lưng”, “ho nhìu” | Chưa đủ căn cứ trong từ điển v1; giữ nguyên văn bản cho Điều dưỡng              |

## 6. Điều kiện tích hợp vào luồng Patient → Nurse

Luồng BF-KW-01: Patient ghi bản khai → nhận diện keyword → hiển thị cụm gốc/nhận diện/phủ định và gợi ý có giải thích → Điều dưỡng đọc bản gốc, xác minh, hoàn tất sinh hiệu → chọn phòng và xác nhận bàn giao. Patient không được tự cấp số phòng từ keyword.

**Cần thực hiện tiếp trước khi bật trên web:**

1. Hiển thị các nhận diện dưới dạng đề xuất, không âm thầm thay danh sách mã đã chọn. Người dùng/Điều dưỡng xác nhận hoặc bác bỏ; không chặn lưu nháp khi chưa có keyword.
2. Đối chiếu nguyên tử với danh mục. Ví dụ PRODUCTIVE_COUGH không đủ để tạo SYM_COUGH_CHEST; DYSURIA không đủ để khẳng định cả tiểu nhiều lần. Có thể cần mã nguyên tử mới và migration có backup/audit; không sửa migration đã chạy.
3. Kết hợp mã đã xác minh và văn bản theo cùng quy tắc xung đột. Khi bất đồng, giữ cả nguồn và yêu cầu kiểm tra, không ưu tiên văn bản ghi chú để ghi đè mã.
4. Chỉ lấy chuyên khoa cấu hình hợp lệ. Khi Admin thay mapping, không dùng P.105 hardcode để vượt cấu hình; nếu phòng đóng/lưu trữ thì dừng gợi ý đích đó.
5. Lưu dấu vết phiên bản từ điển, revision bản khai và xác nhận của Điều dưỡng khi dùng để bàn giao. Không ghi thêm thông tin sức khỏe nguyên văn vào log ứng dụng thông thường.
6. Kiểm lại cập nhật revision, khóa sửa khi sàng lọc bắt đầu, chống gửi lặp, lỗi mạng và giữ dữ liệu nháp. Form hoàn tất hiện còn yêu cầu mã/không triệu chứng: cần chỉnh đồng bộ khi cho dùng đề xuất keyword.

Đây là kế hoạch tích hợp, **chưa phải mô tả tính năng đã triển khai**. Chưa thay đổi Neon, UI Patient/Nurse hoặc điều kiện phân phòng trong đợt chuẩn hóa này.

## 7. Tiêu chí nghiệm thu và kiểm thử

| Mã       | Cho / Khi / Thì                                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------ |
| AC-KW-01 | Mỗi alias có dấu/không dấu đúng danh sách / nhận diện / trả đúng finding, không bịa thuộc tính bổ sung |
| AC-KW-02 | Phủ định rõ / nhận diện / không tạo chuyên khoa từ bằng chứng phủ định                                 |
| AC-KW-03 | Nhiều chuyên khoa hoặc mâu thuẫn / nhận diện / trả REVIEW_REQUIRED và không có suggestedDepartmentCode |
| AC-KW-04 | Chỉ thông tin chưa đặc hiệu hoặc ngoài từ điển / nhận diện / INSUFFICIENT_DATA                         |
| AC-KW-05 | Tái khám không triệu chứng / nhận diện / không làm mất ngữ cảnh, không tự đổi checkbox                 |
| AC-KW-06 | Có kết quả / kiểm evidence / truy được mệnh đề gốc, trường nguồn, ruleId và version                    |
| AC-KW-07 | Từ điển thay đổi / kiểm fixture / không trùng alias chuẩn hóa giữa các luật khác nhau; JSON khớp code  |

Bộ test có 44 câu kịch bản, 48 alias khẳng định, 48 alias có phủ định và 4 kiểm tra hợp đồng: **144/144 đạt**. Đây là dữ liệu test tác giả xây dựng, không phải kiểm định trên người bệnh thực hoặc bộ kiểm định độc lập; chưa có precision/recall lâm sàng. Các test không chứng minh hoàn tất tích hợp web.

Tệp kỹ thuật: src/triage/pilot-keywords.ts; src/triage/pilot-keywords.spec.ts; test/fixtures/pilot-keywords-v1.json; test/fixtures/pilot-keywords-v1-cases.json. Chạy `node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand src/triage/pilot-keywords.spec.ts` trong repo API.

Nguồn về phạm vi và giới hạn y khoa vẫn theo [mapping pilot](pilot-mapping-v1.md), gồm CDC/WHO/NIDDK và giáo trình đã đối chiếu. Alias, phủ định và thứ tự luật là đặc tả phần mềm của đồ án; các nguồn y khoa không chứng nhận chất lượng bộ phân tích tiếng Việt hoặc gán mã phòng.

## 8. Quản lý thay đổi

Mỗi luật giữ ID ổn định. Thêm biến thể phải có câu khẳng định/phủ định tương ứng, mô tả phạm vi và ghi phiên bản. Thay chuyên khoa hoặc ý nghĩa finding phải rà ảnh hưởng lên mapping và ca test cũ. Không đưa mọi từ gần giống vào alias tự động, không thêm bệnh thứ năm vào phạm vi pilot.

03/12/2026: tạo bản v1 theo yêu cầu chuẩn hóa keyword; giữ nguyên mapping production và dữ liệu Neon. Trạng thái: có bản chuẩn hóa và kiểm thử kỹ thuật; các bước tích hợp UI/API ở mục 6 chưa thực hiện.
