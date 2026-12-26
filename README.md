# Xếp sân cầu lông

Web giúp host buổi giao lưu xếp sân đánh đôi: ai cũng được đánh số set gần bằng nhau, gặp người cùng trình, ít lặp lại một cặp.

## Chạy

Bản đang chạy: https://quanghung2712.github.io/xep-san-cau-long/ (tự cập nhật sau mỗi lần push lên nhánh `main`).

Chạy trên máy: mở `index.html` bằng trình duyệt, không cần cài đặt hay server.

Mặc định dữ liệu lưu trong `localStorage` của trình duyệt, mỗi máy một bản riêng. Muốn nhiều host dùng chung thì nối Google Sheet, xem `google-sheet/HUONG-DAN.md`. Điền link `/exec` vào `js/config.js` thì mọi máy mở trang là tự nối vào Sheet đó.

## Đăng ký trước và điểm danh

Thêm người ở chế độ Đăng ký trước để biết có bao nhiêu người. Tới giờ, vào Người chơi và tick ai đã đến; chỉ người đã đến mới được xếp sân và tính tiền.

## Đồng bộ

`js/doc.js` so và ghép thay đổi theo từng trường. App gửi thay đổi ngay khi bấm và hỏi bản mới mỗi 6 giây; mất mạng thì giữ lại và gửi sau. `google-sheet/Code.gs` từ chối hai trận cùng một sân hoặc cùng một người. `test/gas-mock.js` giả lập Google Sheet để test.

## Danh sách người đã lưu

Ai được nhập một lần sẽ được lưu tên, trình, nam/nữ. Lần sau bấm Thêm người rồi chọn. Danh sách này giữ qua các buổi và nằm trong file sao lưu.

## Thu tiền

Mục Thu tiền liệt kê mọi người đã tới buổi này. Host chạm vào tên khi nhận được chuyển khoản; người chưa chuyển nằm trên đầu.

## Cách xếp

`js/scheduler.js` xét mọi nhóm 4 người đang chờ và cả 3 cách chia đội, tính điểm phạt rồi chọn phương án thấp nhất:

- đánh nhiều set hơn người ít set nhất (nặng nhất)
- chênh trình trong nhóm 4 và giữa hai đội
- đã từng chung đội, đã từng đối đầu
- chờ càng lâu càng được ưu tiên

Mỗi sân chọn được loại trận: Tất cả, Đôi nam, Đôi nữ, Nam nữ (mỗi đội một nam một nữ). Người chưa chọn nam/nữ chỉ được xếp vào loại Tất cả.

Trọng số nằm ở `WEIGHTS` đầu file. Số set và số lần gặp nhau luôn tính lại từ lịch sử trận.

## Kiểm thử

    node --test
    node test/scheduler.test.js --report     # kết quả từng buổi mô phỏng
    node test/scheduler.test.js --tune 25    # thử trọng số set khác
