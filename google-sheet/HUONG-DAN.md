# Nối app với Google Sheet

Chỉ một host làm phần này, một lần. Bước 1 và 2 làm trên máy tính. Các host khác chỉ cần mở link mời.

## 1. Tạo bảng tính và dán mã

1. Mở https://sheets.new, đặt tên, ví dụ "Giao lưu cầu lông".
2. Vào **Tiện ích mở rộng > Apps Script**.
3. Xoá hết mã có sẵn, dán toàn bộ nội dung file `Code.gs`, bấm **Lưu**.

## 2. Triển khai

1. Bấm **Triển khai > Tuỳ chọn triển khai mới**.
2. Bấm bánh răng cạnh "Chọn loại", chọn **Ứng dụng web**.
3. **Thực thi dưới dạng**: Tôi.
4. **Ai có quyền truy cập**: **Bất kỳ ai** (không chọn "Bất kỳ ai có Tài khoản Google").
5. Bấm **Triển khai**, rồi **Cấp quyền truy cập** và chọn tài khoản của bạn. Google có thể cảnh báo ứng dụng chưa được xác minh vì đây là mã bạn tự dán: bấm **Nâng cao**, rồi **Đi tới ...**.
6. Chép **URL của ứng dụng web**, kết thúc bằng `/exec`.

## 3. Nối app

**Tự nối (dùng một Sheet duy nhất):** dán link `/exec` vào `js/config.js` rồi đưa trang lên lại. Máy nào mở trang cũng tự nối, bỏ qua phần còn lại của bước này. Ai biết địa chỉ trang đều xem và sửa được danh sách.

Nếu để trống `js/config.js` thì nối tay như sau.

**Nối lần đầu từ máy đang có dữ liệu** (ví dụ điện thoại bạn đang dùng để xếp sân). Máy nối đầu tiên đưa dữ liệu của nó lên Sheet; các máy nối sau sẽ lấy dữ liệu từ Sheet thay cho buổi của máy đó. Hãy gửi link `/exec` sang máy ấy rồi:

1. Trong app, bấm biểu tượng đám mây ở góc trên, dán link vừa chép, bấm **Kết nối**. Dữ liệu trên máy này được đưa lên Sheet.
2. Bấm lại biểu tượng đám mây, chọn **Chép link mời** rồi gửi cho các host khác. Link mời dùng địa chỉ trang đang mở, nên nếu trang đang chạy trong Wi-Fi nhà thì host khác phải cùng Wi-Fi. Khi đưa trang lên mạng, mở trang ở địa chỉ mới, nối lại cùng link `/exec` rồi chép link mời mới.

## Nhập thẳng vào Sheet

- Tab **Buổi này**: gõ tên ở dòng trống đầu tiên (rồi chọn Giới tính và Trình ở hai cột bên cạnh) để đăng ký trước. App nhận trong khoảng 10 giây khi có máy đang mở. Sửa được Tên, Giới tính, Trình của người đã có.
- Tab **Người đã lưu**: gõ thêm người để lần sau chọn.
- Các cột khác và tab **Trận** chỉ để xem, app sẽ ghi đè. Muốn xoá người, điểm danh hay xác nhận chuyển khoản thì làm trong app.
- Đừng xoá tab ẩn `_dulieu`, đó là dữ liệu gốc.

## Bảo mật

Ai có link `/exec` hoặc link mời đều xem và sửa được danh sách, nên chỉ gửi cho host. Nếu link bị lộ: vào **Triển khai > Quản lý các bản triển khai**, lưu trữ bản cũ, tạo bản mới và gửi lại link mời.

## Khi sửa Code.gs

Vào **Quản lý các bản triển khai**, bấm bút chì, chọn **Phiên bản mới** rồi **Triển khai**. Làm vậy thì link giữ nguyên.
