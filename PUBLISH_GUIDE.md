# Hướng dẫn Xuất bản GDrive Downloader lên Chrome Web Store

Để đưa tiện ích của bạn lên cửa hàng chính thức, hãy thực hiện theo các bước chi tiết dưới đây.

## 1. Chuẩn bị Tài khoản Nhà phát triển

1. Truy cập [Chrome Web Store Developer Console](https://chrome.google.com/webstore/devconsole).
2. Đăng nhập bằng tài khoản Google.
3. Thanh toán phí đăng ký một lần là **5 USD** (đây là phí của Google để hạn chế spam).

## 2. Chuẩn bị File Nén (Zip)

Bạn cần nén toàn bộ nội dung trong thư mục `gdrive-downloader-extension` thành một file `.zip`.
- **Lưu ý:** Không nén thư mục cha, hãy chọn tất cả các file bên trong (manifest.json, background/, popup/,...) rồi mới nén.
- Đảm bảo file `manifest.json` nằm ở ngay thư mục gốc của file Zip.

## 3. Chuẩn bị Tài nguyên Hình ảnh

Google yêu cầu các hình ảnh sau để hiển thị trên cửa hàng:
- **Icons:** Bạn đã có trong thư mục `/icons` (16x16, 48x48, 128x128). Đảm bảo chúng là hình ảnh PNG chất lượng cao.
- **Screenshots:** Ít nhất 1 hình ảnh (khuyên dùng 4-5 hình) kích thước **1280x800** hoặc **640x400**.
- **Promo Tile:** Một ảnh đại diện kích thước **440x280**.

## 4. Khai báo Quyền (Permissions) & Quyền riêng tư

Tiện ích này sử dụng các quyền "nhạy cảm" (High Risk), nên khi upload bạn cần điền phần **Justification** (Lý do sử dụng) như sau:

| Quyền | Lý do giải trình (Tiếng Anh) |
| :--- | :--- |
| **`cookies`** | To authenticate requests to Google Drive and bypass download restrictions for restricted videos owned by the user. |
| **`scripting`** | To extract internal stream mapping from the Google Drive page context that is not available via public APIs. |
| **`downloads`** | To save the processed video files directly to the user's local storage with proper naming. |
| **`host_permissions`** | Required to fetch video data from googlevideo.com and drive.google.com domains. |

## 5. Chính sách Quyền riêng tư (Privacy Policy)

Google **bắt buộc** bạn phải có link dẫn đến Chính sách quyền riêng tư vì tiện ích có sử dụng dữ liệu người dùng (Cookies).
- Bạn có thể tạo một trang Google Doc công khai hoặc sử dụng GitHub Pages để host một file `privacy.txt`.
- Nội dung tóm tắt: "Tiện ích GDrive Downloader không thu thập, lưu trữ hay chia sẻ thông tin cá nhân. Cookies chỉ được sử dụng cục bộ trên máy người dùng để xác thực với Google Drive."

## 6. Các bước Upload

1. Bấm nút **+ New Item** trong Developer Console.
2. Upload file `.zip` bạn đã chuẩn bị.
3. Điền các thông tin: Tên, Mô tả ngắn, Mô tả chi tiết (dùng các từ khóa như: GDrive video downloader, bypass restricted downloads).
4. Tải lên các ảnh Screenshot và Promo.
5. Ở tab **Privacy**, điền lý do giải trình quyền (như bảng ở mục 4).
6. Bấm **Submit for Review**.

---

### 💡 Mẹo nhỏ cho bạn:
- Quá trình kiểm duyệt của Google thường mất từ **2 đến 7 ngày**. 
- Nếu bị từ chối, Google sẽ gửi email báo lỗi (thường là do thiếu giải trình quyền). Bạn chỉ cần sửa theo hướng dẫn của họ và nộp lại.
- Tên tác giả **Trần Đại Quý** đã được tôi cài sẵn trong mã nguồn, nó sẽ hiển thị rất chuyên nghiệp trên cửa hàng!

Chúc bạn xuất bản thành công siêu phẩm này! 🚀
