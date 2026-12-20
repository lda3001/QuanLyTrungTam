# Thanh toán học phí qua SePay

## Cấu hình

1. Chạy `npm run db:migrate` trên cơ sở dữ liệu MySQL mà ứng dụng đang sử dụng.
2. Đặt `SEPAY_BANK`, `SEPAY_ACCOUNT_NUMBER` và tùy chọn `SEPAY_ACCOUNT_NAME` trong `.env` của máy chạy Express. Nếu dùng Electron đã đóng gói, đặt cùng thông tin tài khoản trong `%APPDATA%\quanly-trungtam\.env`. Giữ số tài khoản dưới dạng chuỗi để giữ các số 0 ở đầu.
3. Nếu tên `gateway` SePay gửi khác mã ngân hàng dùng để tạo QR, đặt `SEPAY_GATEWAY` theo giá trị của SePay ở cả web và Electron.
4. Đặt `SEPAY_WEBHOOK_API_KEY` trong môi trường của Express. Bật xác thực **API Key** với cùng khóa ở SePay. SePay gửi header `Authorization: Apikey <khóa>`. [Tài liệu xác thực](https://developer.sepay.vn/vi/sepay-webhooks/xac-thuc)
5. Chạy `npm run start:web` hoặc khởi động lại dịch vụ Express đang triển khai. Trỏ URL webhook công khai HTTPS của SePay tới `/api/webhooks/sepay` trên Express. Chọn sự kiện **tiền vào** cho đúng tài khoản ngân hàng. Cho phép gửi giao dịch không nhận diện được mã để chúng xuất hiện trong bảng đối soát. [Tài liệu tích hợp webhook](https://developer.sepay.vn/vi/sepay-webhooks/tich-hop-webhook)

Ví dụ URL cho tên miền đã trỏ về máy chủ Express là `https://hocphi.example.com/api/webhooks/sepay`. Electron và Laragon có thể sử dụng cùng MySQL. Điểm nhận webhook nằm trên Express.

## Gửi thông báo và đối soát

- Từ **Công nợ học phí**, bấm biểu tượng **Nhắn học phí** trên dòng ghi danh. Trong **Message**, cũng có thể bấm **Soạn thông báo học phí** và chọn lớp. Tạo nội dung, đưa vào ô soạn rồi bấm **Gửi**. Khi đã thiết lập tài khoản nhận tiền, Zalo gửi ảnh QR SePay kèm chú thích gồm số tiền và mã chuyển khoản `HP…`. [Tài liệu QR thanh toán](https://developer.sepay.vn/vi/sepay-webhooks/tao-qr-va-form-thanh-toan)
- SePay ghi phiếu thu chuyển khoản nếu giao dịch tiền vào khớp tài khoản, mã, số tiền và công nợ còn lại. Gửi lặp cùng mã giao dịch sẽ dùng kết quả đối soát đã lưu.
- Mở **Phiếu thu học phí → Đối soát SePay** để xem khoản cần kiểm tra thủ công, ví dụ thiếu mã, sai số tiền hoặc công nợ đã thay đổi. Đối chiếu giao dịch ngân hàng trước khi lập phiếu thu thủ công.

## Xử lý trực tiếp trong bảng

Sau khi chạy `npm run db:migrate`, tài khoản có quyền **Xem học phí** và **Lập phiếu thu** có thể chọn **Xử lý** trên từng dòng trong **Cần đối soát**. Kiểm tra giao dịch ngân hàng, số tiền, nội dung và mã tham chiếu trước khi chọn cách xử lý.

- **Lập phiếu mới** khi chưa thu. Tìm học viên theo tên, mã hoặc lớp và chọn đúng ghi danh. Hệ thống ghi toàn bộ số tiền chuyển vào một phiếu, dùng ngày giao dịch và từ chối nếu số tiền vượt công nợ hiện tại.
- **Liên kết phiếu có sẵn** khi đã thu thủ công. Tìm theo mã phiếu hoặc học viên. Chỉ phiếu chuyển khoản còn hiệu lực, đúng số tiền và chưa gắn với giao dịch SePay khác mới có thể liên kết. Thao tác này không phát sinh khoản thu mới.
- **Không lập phiếu** khi đã xử lý bên ngoài sổ thu, chẳng hạn đã hoàn tiền cho người chuyển nhầm. Việc xác nhận không thực hiện lệnh hoàn tiền ngân hàng.

Nhập ghi chú và chọn **Xác nhận hoàn tất**. Giao dịch rời danh sách chờ. Mở **Tất cả → Chi tiết** để xem nguyên nhân ban đầu, cách xử lý, người xác nhận, thời gian, ghi chú và mã phiếu nếu có. Giao dịch đã hoàn tất không thể xác nhận lần hai. Tài khoản chỉ có quyền xem vẫn đọc được chi tiết.

## Dữ liệu đối soát mẫu

Chạy `npm run db:seed:sepay` trên database dùng để trình diễn. Lệnh lưu 8 giao dịch vào bảng `sepay_tuition_events` và cập nhật mã của bộ mẫu cũ. Chạy lại không tạo bản ghi trùng. Mục **Cần đối soát** hiển thị 7 giao dịch mẫu, mục **Tất cả** hiển thị cả 8 cùng các giao dịch SePay khác.

Mã hiển thị gồm 5 chữ số, mã tham chiếu ngân hàng bắt đầu bằng `FT`. Di chuột lên mã giao dịch để nhận biết giao dịch mô phỏng. Khóa nội bộ có tiền tố `sample:` để tránh trùng ID của webhook thật.

Giao dịch mẫu đang chờ xử lý hỗ trợ cả ba lựa chọn như giao dịch thật. Nên thử trên database riêng. **Lập phiếu mới** ghi vào sổ thu theo ngày giao dịch và giảm công nợ. **Liên kết phiếu có sẵn** giữ nguyên doanh thu nhưng phiếu đã chọn sẽ không thể gắn với giao dịch khác. **Không lập phiếu** chỉ lưu kết quả xử lý. Chạy lại lệnh tạo mẫu vẫn giữ kết quả đã xác nhận.

## Kiểm thử webhook cục bộ

Dùng một máy chủ MySQL thử nghiệm trên máy tính với tài khoản có quyền tạo và xóa database thử nghiệm. Đặt biến môi trường trong PowerShell, thay thông tin kết nối trong ví dụ bằng thông tin của máy thử nghiệm và bỏ trống tên database.

```powershell
$env:SEPAY_TEST_MYSQL_URL = 'mysql://test_user:mat_khau@127.0.0.1:3306'
npm run test:sepay
```

Lệnh tạo database riêng có tên ngẫu nhiên bắt đầu bằng `qltt_sepay_test_`, chạy migration, tạo dữ liệu mẫu và xóa database vừa tạo khi kết thúc. Bộ kiểm thử gửi 8 giao dịch mẫu đến Express trên máy cục bộ, kiểm tra kết quả trong MySQL, việc gửi lặp webhook, khóa xác thực, dữ liệu đầu vào, quyền xem và bộ lọc. Không cần kết nối SePay hay Zalo.
