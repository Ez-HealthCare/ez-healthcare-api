# Đánh giá mapping và ETA phiên bản 1

Ngày 03/12/2026. Dataset pilot-routing-v1, seed 20261203. Chạy mã production đã build; không kết nối hoặc thay đổi DB.

## Mapping

16/16 ca kỳ vọng đạt, bao phủ 4 bệnh/3 chuyên khoa cùng ca thiếu dữ liệu, nhiều chuyên khoa, phòng tạm dừng/lưu trữ, phòng xét nghiệm không hợp lệ và red flag riêng. Đây là độ phù hợp với fixture định tuyến của dự án, không phải độ chính xác chẩn đoán hoặc thẩm định chuyên môn. Quyết định phòng do Điều dưỡng xác nhận, CLS do Bác sĩ chỉ định. Bộ nguồn và từng đầu vào/kết quả trong mapping-cases.json.

## Phương pháp ETA

3000 ảnh chụp hàng đợi mô phỏng độc lập: 3 trạm × 5 kịch bản × 200 quan sát. Không gọi đây là 200 lượt bệnh nhân thật hoặc thí nghiệm giảm chờ của một hành trình. Dự báo dùng estimateReceptionStart; tham chiếu là bộ lập lịch sự kiện rời rạc độc lập, biết thời lượng phục vụ thực đã sinh. Tham chiếu không dùng ETA để tính thời điểm thực.

Reception mặc định 2 quầy/5 phút, Nurse 2 trạm/7 phút, Doctor 1 bác sĩ/12 phút. Đây là giả định mô phỏng, không phải đo tại viện. Kịch bản biến động lấy thời lượng 0,6–1,4 lần giá trị trung bình; kịch bản quá giờ phục vụ cho công việc đang giữ vị trí kéo dài gấp đôi; giảm công suất dùng số vị trí thực quan sát được. Hàng ưu tiên/FIFO và cấp lại sảnh được kiểm riêng với thứ tự tham chiếu. Các điều kiện ngoài ca được cắt theo cửa sổ của quan sát; test service riêng kiểm việc áp dụng giờ ca tại Reception/Doctor.

| Trạm      | Kịch bản          | Số mẫu | Cặp có thể tính sai số | Có dự báo % | Phủ trong mẫu có tham chiếu % | MAE phút        | P90 phút        |
| --------- | ----------------- | ------ | ---------------------- | ----------- | ----------------------------- | --------------- | --------------- |
| reception | fixed-duration    | 200    | 200                    | 100.00      | 100.00                        | 0.00            | 0.00            |
| reception | variable-duration | 200    | 200                    | 100.00      | 100.00                        | 0.88            | 2.04            |
| reception | overdue-service   | 200    | 0                      | 0.00        | 0.00                          | Không có cặp đo | Không có cặp đo |
| reception | near-shift-end    | 200    | 125                    | 62.50       | 100.00                        | 0.00            | 0.00            |
| reception | capacity-change   | 200    | 200                    | 100.00      | 100.00                        | 0.00            | 0.00            |
| nurse     | fixed-duration    | 200    | 200                    | 100.00      | 100.00                        | 0.00            | 0.00            |
| nurse     | variable-duration | 200    | 200                    | 100.00      | 100.00                        | 1.38            | 2.99            |
| nurse     | overdue-service   | 200    | 0                      | 0.00        | 0.00                          | Không có cặp đo | Không có cặp đo |
| nurse     | near-shift-end    | 200    | 50                     | 25.00       | 100.00                        | 0.00            | 0.00            |
| nurse     | capacity-change   | 200    | 200                    | 100.00      | 100.00                        | 0.00            | 0.00            |
| doctor    | fixed-duration    | 200    | 200                    | 100.00      | 100.00                        | 0.00            | 0.00            |
| doctor    | variable-duration | 200    | 200                    | 100.00      | 100.00                        | 3.58            | 8.19            |
| doctor    | overdue-service   | 200    | 0                      | 0.00        | 0.00                          | Không có cặp đo | Không có cặp đo |
| doctor    | near-shift-end    | 200    | 0                      | 0.00        | Không có cặp đo               | Không có cặp đo | Không có cặp đo |
| doctor    | capacity-change   | 200    | 200                    | 100.00      | 100.00                        | 0.00            | 0.00            |

## Cách đọc kết quả

MAE/P90 chỉ tính trên các cặp có cả dự báo và thời điểm tham chiếu. Mẫu không có dự báo không bị gán sai số 0; xem tỷ lệ có dự báo và độ phủ bên cạnh. Mẫu không thể hoàn thành trong ca theo tham chiếu được ghi riêng, không tự bỏ để làm đẹp số đo. Bias, sai số lớn nhất, tỷ lệ dự báo sớm và số dự báo có tham chiếu ngoài ca nằm trong eta-summary.json. Kịch bản thời lượng cố định là kiểm tính đúng công thức, không chứng minh dự báo người thật chính xác tuyệt đối.

Không có dự báo vượt cửa sổ được cấp trong bộ mô phỏng. Khi đã quá thời lượng mà chưa nhận tín hiệu giải phóng, mô hình hiện chủ động trả chưa có dự báo, nên kịch bản overdue có thể có độ phủ bằng 0. Đây là giới hạn công thức đang có, không ghi là ETA chính xác. Chưa chốt ngưỡng MAE chấp nhận, chưa đo người dùng thật, độ trễ WebSocket, sai số nhân sự hoặc tối ưu CLS/giảm 20% thời gian chờ.

## Thu thập khi bạn chạy E2E

Ghi VisitId giả, chặng, calculatedAt, estimatedStartAt và thời điểm thực bắt đầu Reception/Nurse/Doctor; số vị trí nhận thực tế, lần tạm hoãn/quay lại và ca. So dự báo cuối trước bắt đầu và một dự báo ở mốc cố định, không chọn dự báo tốt nhất sau khi biết kết quả. Không ghi tên, CCCD, OTP hoặc mật khẩu trong bộ đo. Dùng trường nullable cho lần không dự báo được; ghi rõ lý do và không thay bằng 0.

## Tái lập

Trong repo API: npm run build, sau đó node --loader ./esm-loader.mjs tools/evaluate-pilot.mjs <thư mục đầu ra>. So eta-summary.json và mapping-cases.json khi chạy lại cùng seed. Các file JSON là dữ liệu/bằng chứng, không phải seed vào Neon.

## Dữ liệu vận hành Neon đọc ngày 03/12/2026

Hai chu kỳ sảnh có cả dự báo cuối trước phục vụ và actualStartedAt: MAE 6,32 phút, P90 11,07 phút. Đây là số liệu lịch sử rất ít mẫu, không phải thử nghiệm riêng phiên bản mới hoặc kết luận đủ độ chính xác. Nurse/Doctor chưa có dữ liệu snapshot bền vững đủ để tính MAE thực. Các số mô phỏng ở trên không thay thế số liệu này. Bộ phận đo chọn snapshot trước thời điểm thực, không chọn dự báo tốt nhất sau khi biết kết quả.
