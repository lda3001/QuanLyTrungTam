# Đối chiếu báo cáo Sao Việt với mã nguồn hiện tại

Các số trang dưới đây là số in ở chân trang bản PDF “Lê Đức Anh-225748020110290 - Bản cập nhật”. Trang in 38 nằm ở trang thứ 39 của tệp nếu trình đọc đếm cả bìa. Đây là hướng dẫn chỉnh sửa, giữ nguyên báo cáo gốc.

## 1. Sửa công thức và ví dụ trước

**Trang 33–34 và Hình 2.4 trang 38.** Bỏ cách chia cho tổng số buổi chưa hủy. Với lớp có kế hoạch 20 buổi, việc hủy một buổi trước ngày ghi danh không làm đổi học phí mặc định của học viên vào sau. Hủy một buổi từ ngày ghi danh làm giảm số buổi đủ điều kiện nếu chưa học bù. Sửa cả chú thích dưới hình, phân biệt chưa tạo buổi nào với đã tạo rồi hủy hết.

**Đoạn thay thế cho mục 2.5.1**

> Khi mở lớp, hệ thống lưu số buổi kế hoạch từ khóa học. Với cách tính mặc định, phí cơ sở bằng mức học phí thỏa thuận nhân với tỷ lệ số buổi đủ điều kiện trên số buổi kế hoạch, làm tròn đến đồng. Tỷ lệ tối đa là 100%. Buổi đủ điều kiện là buổi chưa xóa, chưa hủy và diễn ra từ ngày ghi danh. Nếu lớp chưa có số buổi kế hoạch, hệ thống dùng tổng số buổi chưa xóa, kể cả buổi đã hủy. Nếu chưa có bản ghi buổi học nào còn hiệu lực sau khi loại bản ghi đã xóa, phí cơ sở mặc định bằng mức thỏa thuận. Nếu đã tạo lịch nhưng hủy hết các buổi, phí cơ sở mặc định bằng 0.

**Ví dụ thay cho đoạn cuối trang 38.** Giả sử An ghi danh từ buổi thứ 6, mức thỏa thuận là 2.000.000 đồng và kế hoạch là 20 buổi. Hai buổi bị hủy đều sau ngày An vào lớp, chưa học bù, cả hai tháng vẫn còn buổi đủ điều kiện.

| Khoản tính | Ban đầu | Sau khi hủy hai buổi |
|---|---:|---:|
| Phí cơ sở mặc định | 2.000.000 × 15/20 = 1.500.000 | 2.000.000 × 13/20 = 1.300.000 |
| Theo buổi, 100.000 đồng/buổi | 1.500.000 | 1.300.000 |
| Theo tháng, 750.000 đồng/tháng | 1.500.000 | 1.500.000 |
| Cố định | 1.500.000 | 1.500.000 |
| Phải đóng theo cách mặc định, giảm 100.000 và phụ thu 50.000 | 1.450.000 | 1.250.000 |
| Còn thiếu nếu đã nộp 500.000 | 950.000 | 750.000 |

Các giá trị ban đầu của Bảng 2.12, Bảng 3.2 và KT-04-04 vẫn đúng. Ghi rõ giả định lớp có kế hoạch 20 buổi. Cột sau khi hủy là phép tính minh họa. Bộ kiểm thử tự động dùng tình huống hủy khác.

Nguồn đối chiếu trong dự án gồm [cách lưu kế hoạch](../src/main/repositories/class.repository.ts#L185), [công thức](../src/main/database/schema/tuition-view.ts) và [ca kiểm thử học phí](../server/settlement.test.ts#L98).

## 2. Cập nhật nghiệp vụ và giao diện

| Vị trí | Nội dung cần sửa hoặc bổ sung |
|---|---|
| Mục 1.2.2, 1.2.4 và 2.1.2, tr. 6–7, 12 | Phân biệt hồ sơ giáo viên với tài khoản. Nghỉ một buổi có thể phân người dạy thay, dời hoặc hủy buổi. Nghỉ hẳn thì chuyển lớp, rà soát các buổi gắn giáo viên riêng, đổi trạng thái hồ sơ và khóa tài khoản riêng. Trạng thái “Đã nghỉ” loại giáo viên khỏi danh sách chọn mới. Không tự chuyển lịch hoặc khóa đăng nhập. |
| Mục 1.2.3–1.2.6 và 1.4.1, tr. 7–10 | Bổ sung xem trước và xử lý trùng lịch, hủy lớp và quyết toán, hủy phiếu có lý do, xử lý giao dịch chưa khớp, phân quyền dữ liệu tài chính trên Tổng quan. Giữ sáu Sprint hiện có nếu đây là các cải tiến trong từng nhóm. |
| Mục 2.3, 2.5, 3.4 và 3.6, tr. 20–27, 34–39, 53–55, 58–60 | Bổ sung ca sử dụng “Hủy lớp và quyết toán”. Người có quyền nhập lý do, xem học phí đề xuất theo buổi đã hoàn thành từ ngày ghi danh đến ngày quyết toán và cách tính phí, điều chỉnh mức chốt từng người rồi xác nhận. Hệ thống hủy các buổi chưa dạy, kết thúc lượt đang học và lưu lịch sử. Chụp lại Hình 3.2 với tài khoản đủ quyền và thêm ảnh hộp thoại quyết toán. |
| Mục 2.4, UC-03-01, Hình 2.3, Bảng 3.5–3.6, tr. 28–34 và 55–58 | Thêm bước xem trước. Kiểm tra chồng giờ của cùng lớp, phòng, giáo viên và học viên đang học chung tính từ khi cả hai ghi danh có hiệu lực. Cho phép đổi phòng, đổi giờ, đổi cả hai, tự dời đến ngày trống hoặc bỏ qua. Kiểm tra lại trước khi lưu. Nếu còn xung đột thì từ chối lưu đợt sinh lịch. Khi thay lịch, chỉ thay buổi ở trạng thái dự kiến và chưa điểm danh. Lớp đã kết thúc hoặc hủy chỉ được xem lại điểm danh. Giữ Hình 3.3 nếu ảnh lịch tuần vẫn đúng, bổ sung ảnh xem trước. |
| Mục 2.5.5 và 3.6.2, tr. 39, 58–59 | Đổi “chỉnh sửa hoặc xóa” thành “chỉnh sửa hoặc hủy phiếu theo quyền và trạng thái”. Bổ sung lọc theo trạng thái, xem lịch sử hủy và cập nhật Hình 3.4. Hủy cần quyền `payment:cancel` và lý do. Phiếu còn trong lịch sử, bị loại khỏi số thu và không được sửa, in hoặc hủy lần nữa. Phiếu đã hoàn, đã liên kết SePay hoặc gắn với ghi danh đã quyết toán cũng bị khóa sửa và hủy. |
| Mục 2.6, UC-05-02, Hình 2.5, Bảng 3.8–3.9, tr. 40–44 và 60–63 | Từ nhánh chưa khớp, thêm ba lựa chọn “Lập phiếu mới”, “Liên kết phiếu có sẵn”, “Không lập phiếu”. Người xử lý cần quyền xem học phí và lập phiếu, phải ghi chú. Liên kết yêu cầu phiếu chuyển khoản đúng số tiền, còn hiệu lực, chưa gắn giao dịch khác. Hai lựa chọn cuối không tăng doanh thu. Ghi danh đã quyết toán bị loại khỏi luồng tạo thông báo và ghép tiền tự động. |
| KT-05-04, tr. 63 | Sửa kết quả mong đợi thành “Cần đối soát chỉ hiển thị giao dịch chưa khớp tự động và chưa xử lý thủ công”. Giao dịch đã đóng không lập phiếu vẫn tra được trong Tất cả. |
| Mục 2.7, UC-06-01 và Bảng 2.13, tr. 44–47 | Doanh thu tính theo ngày thu, loại phiếu hủy, ghi âm phiếu hoàn do quyết toán và loại phiếu hoàn thông thường. Bảo lưu hoặc chuyển số dư không phát sinh thêm doanh thu. Báo cáo thu học phí lọc theo ngày ghi danh và dùng số đã phân bổ sau quyết toán. |
| Mục 3.8.1–3.8.3, tr. 63–66 | Nêu rõ quyền vào Tổng quan và quyền xem học phí được kiểm tra riêng. Tài khoản thiếu `payment:view` không nhận doanh thu tháng, công nợ, biểu đồ doanh thu, tỷ lệ đóng học phí và phiếu thu gần đây. Hình 3.6 là báo cáo doanh thu, có thể giữ làm minh họa cho tài khoản có quyền. |

**Phân biệt hủy lớp và nghỉ học cá nhân.** Khi hủy lớp, khoản dư có thể hoàn, bảo lưu hoặc chuyển sang ghi danh khác của cùng học viên đủ công nợ. Khoản thiếu có thể được miễn hoặc giữ lại. Khoản vừa đủ được xác nhận đã đủ. Phiếu hoàn chỉ ghi sổ, ngân hàng không tự chuyển tiền. Chức năng này không chứng minh đã có quy trình tự động hoàn tiền cho một học viên tự nghỉ giữa khóa. Mở lớp tiếp tục và chuyển số dư học phí là hai thao tác khác nhau.

**Điểm cần nói đúng khi bảo vệ.** Một giao dịch SePay chưa tự chia cho nhiều ghi danh. Đổi giáo viên một buổi không đổi người phụ trách lớp. Báo cáo giáo viên vẫn đếm buổi hoàn thành theo giáo viên của lớp nên giữ hạn chế về dạy thay ở trang 68.

Nguồn đối chiếu gồm [xếp lịch](../src/main/repositories/session-plan.ts), [quyết toán](../src/main/services/class-settlement.service.ts), [khóa phiếu](../src/shared/payment.ts), [hủy phiếu](../src/main/services/payment.service.ts#L49), [đối soát](../src/main/services/sepay-tuition.service.ts#L302), [Tổng quan](../src/main/services/report.service.ts#L39) và [báo cáo](../src/main/repositories/analytics.repository.ts).

## 3. Bổ sung thiết kế cơ sở dữ liệu

| Vị trí | Thay đổi |
|---|---|
| Hình 2.1, tr. 13 | Có thể giữ sơ đồ chín bảng cốt lõi và thêm sơ đồ riêng. Một lớp có tối đa một bản ghi hủy. Mỗi ghi danh được quyết toán có một bản ghi chốt, có thể gắn với phiếu hoàn hoặc ghi danh nhận số dư. |
| Bảng 2.5, tr. 22 | Thêm `classes.planned_sessions` kiểu INT, cho phép NULL, lưu số buổi kế hoạch. |
| Bảng 2.9, tr. 29–30 | Thêm `class_sessions.generated_from` kiểu VARCHAR(64), cho phép NULL, lưu ngày và giờ gốc để tránh sinh lại buổi đã dời. |
| Bảng 2.11, tr. 35–36 | Thêm `cancelled_by`, `cancelled_at`, `cancel_reason`, `status_before_cancel` và trạng thái `cancelled`. Phân biệt hủy phiếu với hoàn tiền. |
| Mục 2.5.2, tr. 35–36 | Bổ sung `class_cancellations` lưu lý do, người và thời điểm hủy lớp. `tuition_settlements` lưu số buổi đã dạy, số đề xuất, số chốt, đã nộp, khoản dư và cách xử lý từng ghi danh. Mô tả ba view `enrollment_tuition` tính phải đóng, `tuition_postings` tính tiền phân bổ cho ghi danh, `cash_receipts` tính doanh thu. |
| Mục 2.6.2, tr. 40 | Thêm `resolution`, `resolution_note`, `resolved_by`, `resolved_at` vào `sepay_tuition_events`. Mỗi phiếu thu chỉ được liên kết với tối đa một sự kiện SePay. |

Xem [lược đồ quyết toán](../src/main/database/schema/settlement.ts), [phiếu thu](../src/main/database/schema/finance.ts), [lớp và lịch](../src/main/database/schema/academic.ts) và [SePay](../src/main/database/schema/sepay.ts).

## 4. Cập nhật minh chứng kiểm thử và kết luận

**Mục 3.1, Bảng 3.1, tr. 48.** Tài liệu cấu hình dự án nêu MySQL 8.4. Máy cục bộ và lần kiểm thử này dùng MySQL 8.0.30, Node.js 24.18.0. Tách phiên bản mục tiêu và môi trường thực nghiệm để tránh nhầm.

**Mục 3.2.2 và kết luận, tr. 49 và 68.** Có thể dùng đoạn sau sau khi đưa nhật ký vào phụ lục.

> Em đã chạy ba bộ kiểm thử tích hợp trên MySQL 8.0.30 với cơ sở dữ liệu tạm và dữ liệu mẫu. Ba bộ bao gồm sinh lịch, quyết toán học phí và đối soát SePay qua webhook mô phỏng. Node.js ghi nhận 29 kết quả đạt, gồm 3 nhóm cha và 26 ca con, không có lỗi hoặc ca bị bỏ qua. Em cũng kiểm tra giao diện Tổng quan bằng tài khoản thử có bộ quyền Giáo viên và đối chiếu với Quản trị viên. Kết quả này chưa bao phủ toàn bộ 36 kịch bản nghiệp vụ và 4 luồng liên kết trong báo cáo.

| Lệnh | Kết quả gồm nhóm cha | Ca con | Nhật ký |
|---|---:|---:|---|
| `npm run test:schedule` | 7/7 | 6 | [Xếp lịch](schedule.txt) |
| `npm run test:settlement` | 4/4 | 3 | [Quyết toán và hủy phiếu](settlement.txt) |
| `npm run test:sepay` | 18/18 | 17 | [SePay](sepay.txt) |

**Bảng 3.4, 3.6, 3.7, 3.9, 3.10 và 3.11.** Thêm cột “Kết quả thực tế”, “Đánh giá” và “Minh chứng”. Tách ca mới khỏi các mã hiện có nếu thao tác hoặc đầu vào khác. Gợi ý ghi nhận các trường hợp sau.

| Nhóm | Kết quả thực tế có thể đối chiếu | Nguồn |
|---|---|---|
| Xếp lịch | Đổi phòng vẫn bị từ chối nếu trùng học viên. Sinh lại chỉ đề xuất buổi đã bỏ qua. | schedule.txt |
| Học phí | Học viên vào buổi 6 có phí 1.500.000 đồng. Hủy một buổi trước ngày vào vẫn giữ mức này. Sau khi bỏ buổi bù thử nghiệm và hủy thêm một buổi thuộc thời gian học, phí còn 1.400.000 đồng. | settlement.txt và server/settlement.test.ts |
| Hủy phiếu | Thiếu quyền, thiếu lý do hoặc phiếu đã liên kết SePay đều bị từ chối. Hai yêu cầu hủy đồng thời chỉ có một yêu cầu thành công. | settlement.txt |
| Đối soát | Gửi lại cùng giao dịch không tạo thêm phiếu. Liên kết phiếu có sẵn không tăng doanh thu. Đóng không lập phiếu vẫn giữ lịch sử. | sepay.txt |
| Tổng quan | Sau khi chuyển từ Quản trị viên sang Giáo viên trên cùng trình duyệt, Giáo viên vẫn thấy số liệu đào tạo và lịch học nhưng không thấy năm mục tài chính. Kiểm tra API cho kết quả tương ứng. | Kiểm tra trực tiếp trên bản web với tài khoản thử, tách khỏi ba nhật ký trên |

**Mục 3.9 và tr. 68.** Đề xuất thêm luồng hủy lớp → quyết toán → kiểm tra công nợ và doanh thu. Với lớp nhận tiền bảo lưu, đối chiếu số dư trước và sau để chứng minh khoản chuyển không làm tăng doanh thu. Giữ nội dung chưa đánh giá đầy đủ về tải nhiều người dùng, mất kết nối, phục hồi và thống kê dạy thay. Thay kế hoạch “sẽ thử giao dịch SePay gửi lặp” bằng kiểm tra kết nối thực tế và các ca giao diện còn thiếu. Không ghi đã chuyển tiền thật hoặc gửi Zalo thật dựa vào kết quả mô phỏng.

Sau khi chèn hình, bảng và ca sử dụng, cập nhật mục lục, danh mục hình, danh mục bảng và tổng số ca theo bản cuối.
