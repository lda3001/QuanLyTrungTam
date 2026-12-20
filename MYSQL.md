# Chạy Quản Lý Trung Tâm với MySQL

Ứng dụng Web và Electron dùng MySQL 8.4. Các lệnh bên dưới chạy từ thư mục repo với Node.js 22.16 trở lên và MySQL đang hoạt động.

## Chuẩn bị database

Dùng các lệnh SQL sau để tạo database mới và tài khoản dành riêng cho ứng dụng trên máy phát triển.

```sql
CREATE DATABASE quanlytrungtam CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;
CREATE USER 'qltt'@'localhost' IDENTIFIED BY 'mat-khau-tu-chon';
GRANT ALL PRIVILEGES ON quanlytrungtam.* TO 'qltt'@'localhost';
```

Sao chép `.env.example` thành `.env`, sửa `DATABASE_URL` và `SESSION_SECRET`. Mã hóa URL đối với ký tự đặc biệt trong tên tài khoản hoặc mật khẩu kết nối.

```powershell
Copy-Item .env.example .env
npm ci
npm run db:migrate
```

## Nhập dữ liệu SQLite cũ

Chọn chính xác file mà bản cũ sử dụng. Với bản portable SQLite, file nằm ở `data\center.db` cạnh `start-local.cmd` của gói cũ. Với bản chạy từ repo, thứ tự ưu tiên trước đây là `DATABASE_DIR\center.db`, `%APPDATA%\quanly-trungtam\data\center.db`, rồi `data\center.db` trong thư mục chạy.

Chạy import vào database vừa migrate, trước lệnh seed. Script hỗ trợ schema SQLite v1–v5, tạo bản sao nhất quán từ file nguồn, kiểm tra ràng buộc và đối chiếu học phí, công nợ, doanh thu trước khi commit.

```powershell
npm run db:import-sqlite -- "$env:APPDATA\quanly-trungtam\data\center.db"
```

Khi chuyển môi trường dùng thật, dừng bản SQLite trước lần nhập cuối. Đăng nhập bằng tài khoản cũ, kiểm tra danh sách lớp, phiếu thu và báo cáo trước khi cho người dùng ghi vào MySQL. Giữ bản sao SQLite và bản ứng dụng cũ đến khi nghiệm thu xong. Nếu cần quay lại sau khi MySQL đã nhận giao dịch, đối soát các giao dịch phát sinh trước khi mở ghi SQLite.

## Khởi tạo database dùng mới

Đặt `BOOTSTRAP_ADMIN_PASSWORD` từ 8 đến 64 ký tự trong `.env`, sau đó chạy lệnh seed. Tài khoản ban đầu là `admin`.

```powershell
npm run db:seed
```

Với database trắng dùng để demo, có thể chạy `npm run db:seed -- --demo` để tạo lớp, học viên, điểm danh và phiếu thu mẫu. Xóa `BOOTSTRAP_ADMIN_PASSWORD` khỏi cấu hình sau khi khởi tạo.

## Chạy ứng dụng và đóng gói

- Khi phát triển Web, chạy `npm run dev:web`. Để chạy bản Web đã đóng gói, chạy `npm run build:web` rồi `npm run start:web` và mở `http://localhost:3002`. Có thể đổi cổng bằng biến `PORT` trong `.env` rồi khởi động lại.
- Electron dùng `npm run dev`. Với bản Electron đóng gói, đặt `DATABASE_URL` qua biến môi trường của người chạy hoặc file `.env` trong thư mục dữ liệu ứng dụng Electron.
- Bản portable dùng `npm run package:portable`. Gói nằm trong `release/QuanLyTrungTam-mysql-local`. Đặt `.env` cạnh `start-local.cmd`. Từ thư mục gói có thể chạy `runtime\node.exe dist-server\database.mjs migrate`, `seed` hoặc `import-sqlite <đường dẫn>` với cùng cấu hình. Khi chuyển từ bản portable SQLite, dùng gói MySQL đầy đủ.
- Khi cập nhật schema, sao lưu MySQL và chạy migration trước khi khởi động phiên bản mới. Sao lưu dữ liệu bằng công cụ sao lưu MySQL trên máy chủ.

## Chat Zalo từ hồ sơ học viên

Khung **Thông tin liên hệ** trong Message lấy hồ sơ Zalo theo số điện thoại học viên hoặc người giám hộ đã chọn. Tên, ảnh, mô tả, giới tính và sinh nhật xuất hiện khi Zalo trả về các trường đó. Thông tin lấy từ Zalo được dùng để hiển thị trong cuộc chat.

Chạy `npm run db:migrate` để thêm các bảng phiên và lịch sử Zalo. Tài khoản Quản Lý Trung Tâm có quyền **Xem học viên** và **Chat Zalo với học viên** mở mục **Message**, quét QR trong ứng dụng Zalo trên điện thoại rồi xác nhận. Mục **Liên hệ** trong Message tìm theo tên, mã học viên hoặc số điện thoại. Nhấn số điện thoại trong danh sách, hoặc nút **Liên hệ Zalo** trong hồ sơ, để mở thẳng cuộc chat với học viên hoặc người giám hộ.

Phiên đăng nhập và lịch sử thuộc tài khoản Quản Lý Trung Tâm đã quét mã. Phiên được mã hóa bằng `ZALO_SESSION_SECRET` hoặc mật khẩu trong `DATABASE_URL`. Khi cả hai giá trị đều trống, phiên chỉ duy trì trong tiến trình hiện tại. Dùng cùng khóa nếu Web và Electron dùng chung một database.

Ứng dụng lưu tin của các hội thoại học viên đã mở, gồm lịch sử gần đây nếu Zalo cung cấp. Tin văn bản gửi được trực tiếp. Tin ảnh, video và tệp trong lịch sử hiển thị theo loại. Kết nối ZaloCRM đã cấu hình trước đây vẫn mở được lịch sử cũ, kèm nút **Đăng nhập bằng QR** để chuyển sang tài khoản trực tiếp.

## Học phí và quyết toán khi hủy lớp

Sau khi cập nhật, chạy `npm run db:migrate` trên từng database trước khi khởi động bản mới. Migration 0004 ghi nhận số buổi dự kiến của lớp. Lớp mới lấy số buổi từ khóa học ở thời điểm mở lớp. Nếu thiếu kế hoạch, hệ thống dựa vào lịch của lớp, kể cả buổi đã hủy.

- Với mức mặc định, lấy học phí đã thỏa thuận nhân số buổi không bị hủy từ ngày ghi danh, chia số buổi dự kiến rồi làm tròn đến đồng. Mức cơ bản tối đa bằng học phí đã thỏa thuận. Khi chưa xếp buổi nào, tạm hiển thị đủ học phí.
- Để ghi nhận một buổi bù, đổi lịch buổi cũ hoặc giữ buổi cũ ở trạng thái hủy và thêm đúng một buổi mới. Ngày học thực tế quyết định học viên có được tính buổi bù hay không.
- Ví dụ lớp 20 buổi giá 2.000.000 đồng, ghi danh từ buổi 6 và buổi 4 bị hủy thì phải thu 1.500.000 đồng. Nếu bù sau ngày ghi danh, phải thu 1.600.000 đồng. Nếu chưa bù và hủy thêm buổi 10 thì phải thu 1.400.000 đồng.

Trong **Lớp học → Chi tiết lớp → Hủy lớp và quyết toán**, kiểm tra điểm danh và số tiền từng học viên. Cần quyền xem và sửa lớp, xem học phí, tạo phiếu thu và điều chỉnh học phí. Hệ thống bỏ qua học viên đã rút.

1. Chỉ tính buổi **Đã dạy** từ ngày ghi danh đến ngày hủy theo giờ Việt Nam, kể cả khi học viên vắng. Nếu chưa dạy buổi nào, số phải thu đề xuất bằng 0. Học phí tháng tính theo số tháng có buổi đã dạy. Đơn giá riêng tính theo số buổi đã dạy. Mức trọn gói riêng và mức ấn định tính theo tỷ lệ buổi đã dạy trên số buổi của học viên. Phụ thu và giảm giá áp dụng một lần, trừ trường hợp đã ấn định tổng phải thu.
2. Có thể sửa số phải thu. Nếu thừa, chọn hoàn tiền, chuyển lớp hoặc bảo lưu. Nếu thiếu, chọn giữ công nợ hoặc miễn nợ. Số dư mặc định được bảo lưu. Lớp nhận phải đang mở cho cùng học viên và còn nợ ít nhất bằng toàn bộ số dư.
3. Nhập lý do và xác nhận. Hệ thống khóa kết quả, hủy các buổi còn lại và ngừng nhắc học phí. Phiếu hoàn làm giảm doanh thu ngày hoàn và chỉ ghi nhận trên sổ. Trung tâm tự chi tiền. Chuyển lớp và bảo lưu không tạo thêm doanh thu.
4. Mở **Xem quyết toán** tại lớp đã hủy để tra cứu kết quả hoặc chuyển số dư bảo lưu. Mỗi khoản bảo lưu chỉ được dùng một lần. Các khoản giữ nợ vẫn có thể thu từ bảng **Công nợ**.

Chạy `npm run test:settlement` và `npm run test:sepay` với biến `SEPAY_TEST_MYSQL_URL` trỏ tới MySQL cục bộ, không kèm tên database. Mỗi bộ kiểm thử tạo và dọn một database riêng.

## Hủy phiếu thu

Migration 0005 chuyển quyền `payment:delete` sang `payment:cancel` cho các vai trò hiện có. Khi cập nhật bản cài khác, chạy `npm run db:migrate` trước khi mở ứng dụng và đăng nhập lại để nhận quyền mới.

Vào **Học phí → Phiếu thu → ⋯ → Hủy phiếu thu**. Kiểm tra mã phiếu, học viên, lớp, số tiền và ngày thu. Nhập lý do rồi chọn **Xác nhận hủy phiếu**. Dùng cho phiếu ghi sai hoặc ghi trùng. Thao tác không thể hoàn tác và không chuyển tiền cho học viên.

- Danh sách giữ nguyên mã và số tiền gốc. Chọn bộ lọc **Đã hủy** và mở **Đã hủy · Chi tiết** để xem người hủy, thời điểm, lý do và trạng thái cũ.
- Khoản thu được loại khỏi doanh thu ngày thu ban đầu và số đã đóng. Công nợ được tính lại. Khi xuất Excel, cột **Tính vào tổng thu** bằng 0 cho phiếu đã hủy.
- Phiếu đã hủy không thể sửa, hủy lại, in hoặc xuất PDF. Các phiếu đã liên kết SePay, đã hoàn tiền hoặc thuộc ghi danh đã quyết toán cũng bị khóa sửa và hủy.

## Xem trước khi sinh lịch

Chạy `npm run db:migrate` trên bản cài khác để áp dụng migration 0006. Cột `class_sessions.generated_from` lưu ngày và giờ bắt đầu theo lịch gốc cho buổi mới để tránh tạo lại buổi đã đổi giờ hoặc dời ngày.

Vào **Lớp học → Chi tiết & xếp lớp → Sinh buổi học**. Bật **Chỉ xem buổi trùng hoặc đã chỉnh** để kiểm tra từng dòng. Hệ thống kiểm tra lớp, phòng, giáo viên và học viên đang học ở cả hai lớp từ ngày ghi danh muộn hơn. Hai buổi liền giờ được phép. Các buổi đã hủy không chiếm chỗ.

- **Bỏ qua** để lại buổi đó cho lần sinh tiếp theo. Nếu thiếu buổi, kiểm tra số buổi và học phí trước khi gửi thông báo thu.
- **Đổi phòng**, **Đổi giờ** hoặc **Đổi phòng và giờ** chỉ áp dụng cho buổi đang chỉnh.
- **Tự động dời** giữ nguyên giờ và phòng, tìm ngày gần nhất sau ngày gốc mà lớp chưa có buổi và không trùng lịch. Mặc định xét cả cuối tuần. Bật **Chỉ dời vào các thứ đã khai báo** để giới hạn theo lịch tuần. Phạm vi tìm kiếm kết thúc vào ngày kết thúc lớp hoặc sau hai năm từ ngày bắt đầu, tùy mốc nào đến trước.
- Bấm **Kiểm tra lại**, xem cột **Lịch sau kiểm tra** rồi xác nhận tạo. Nếu lịch thay đổi trong lúc xử lý, kiểm tra lại hoặc tải lại lịch gốc.

Chạy `npm run test:schedule` với `SEPAY_TEST_MYSQL_URL` trỏ đến MySQL cục bộ, không kèm tên database. Bộ kiểm thử tạo và dọn database riêng.

## Quản lý phòng học

Chạy `npm run db:migrate` trước khi mở bản mới. Migration 0007 thêm bảng `rooms`. Lệnh đồng bộ lấy phòng từ lớp, khung giờ tuần và buổi học mà không ghi đè thông tin đã khai báo. Mã P.101, P101 và Phòng 101 dùng chung một khóa. Dữ liệu cũ vẫn giữ nguyên cách viết.

Vào **Phòng học** bằng quyền xem lịch. Người có quyền quản lý lịch có thể thêm phòng và sửa thông tin. Mã phòng đã lưu được giữ cố định. Dùng **Ngừng sử dụng** khi phòng không còn hoạt động. Cập nhật sức chứa thực tế cho các phòng cũ để nhận đề xuất khi sinh lịch.

- Tra cứu theo ngày, giờ và sĩ số. **Lịch phòng** hiển thị các buổi theo tháng. Khi chuyển sang bảo trì hoặc hạ sức chứa, kiểm tra các buổi đã xếp để đổi phòng nếu cần. Lịch cũ không tự thay đổi.
- Chọn phòng mặc định của lớp, phòng theo khung giờ tuần hoặc phòng riêng cho buổi lẻ. Khi sinh lịch, hệ thống đối chiếu sĩ số đang học tính đến ngày diễn ra buổi học. Phòng chưa rõ sức chứa vẫn cho phép chọn thủ công. Khi có xung đột, chọn phòng được đề xuất rồi bấm **Kiểm tra lại** trước khi xác nhận.
