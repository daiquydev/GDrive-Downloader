# GDrive Video Downloader — Chrome Extension

Tải video Google Drive bị khóa nút download. Hỗ trợ folder, queue 20 file/batch, realtime speed, tự động chọn chất lượng cao nhất.

---

## Cài đặt Extension (5 bước)

1. Mở Chrome → gõ vào thanh URL: `chrome://extensions`
2. Bật **Developer mode** (góc trên phải)
3. Bấm **Load unpacked**
4. Chọn thư mục: `d:\DowloadGGdrive\gdrive-downloader-extension`
5. Extension xuất hiện → bấm icon ⬇ trên toolbar

---

## Setup Google Sheets Logging (1 lần duy nhất)

Extension tự động log lịch sử tải vào một file Google Sheets của bạn thông qua Google Apps Script.

### Bước 1 — Tạo Google Sheet

1. Vào [Google Sheets](https://sheets.google.com) tạo một bảng tính mới, đặt tên là `DownloadDrive_History`
2. Ở hàng đầu tiên (row 1), hãy tạo các tiêu đề cột (từ A đến L): 
   `url`, `file_id`, `filename`, `size_bytes`, `quality`, `speed_avg_mbps`, `status`, `error`, `started_at`, `finished_at`, `retries`, `token_hint`

### Bước 2 — Tạo Apps Script (Webhook)

1. Trong file Google Sheets vừa tạo, chọn **Extensions** (Tiện ích mở rộng) → **Apps Script**
2. Xóa nội dung mặc định và dán đoạn code sau vào:

```javascript
function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
    
    // Ghi dữ liệu vào sheet theo thứ tự các cột
    sheet.appendRow([
      data.url || '',
      data.file_id || '',
      data.filename || '',
      data.size_bytes || 0,
      data.quality || '',
      data.speed_avg_mbps || 0,
      data.status || '',
      data.error || '',
      data.started_at || '',
      data.finished_at || '',
      data.retries || 0,
      data.token_hint || ''
    ]);
    
    return ContentService.createTextOutput(JSON.stringify({"status": "success"})).setMimeType(ContentService.MimeType.JSON);
  } catch (error) {
    return ContentService.createTextOutput(JSON.stringify({"status": "error", "message": error.toString()})).setMimeType(ContentService.MimeType.JSON);
  }
}
```

### Bước 3 — Deploy Apps Script

1. Nhấn nút **Deploy** (Triển khai) màu xanh góc trên phải → chọn **New deployment** (Triển khai mới)
2. Nhấn biểu tượng bánh răng cạnh "Select type" → chọn **Web app**
3. Cấu hình:
   - Description: `Logging Webhook`
   - Execute as: **Me** (Tài khoản Google của bạn)
   - Who has access: **Anyone** (Bất kỳ ai - để extension có thể gửi data vào)
4. Bấm **Deploy**. Nếu Google yêu cầu cấp quyền (Authorize access), hãy tiến hành đăng nhập và chọn "Advanced" -> "Go to (unsafe)" để cấp quyền.
5. Sao chép địa chỉ hiển thị dưới dạng **Web app URL** (`https://script.google.com/macros/s/AAAA/exec`).

### Bước 4 — Điền vào config.js

Mở file `d:\DowloadGGdrive\gdrive-downloader-extension\config.js`:

```js
GSHEETS_WEBHOOK_URL: 'YOUR_WEBAPP_URL_HERE', // ← Dán Web app URL vừa copy vào đây
```

Sau đó vào `chrome://extensions` → bấm **🔄 Reload** extension.

---

## Cách dùng

### Tải 1 video
1. Mở popup → tab **Tải về**
2. Paste URL video Drive vào ô URL
3. Chọn cookie mode:
   - **🔄 Tự động** — dùng cookie đang đăng nhập trong Chrome (khuyến nghị)
   - **✏️ Thủ công** — paste cookie/token thủ công
4. Bấm **⬇ Tải xuống**

### Tải cả folder
1. Paste URL folder Drive
2. Bấm **🔍 Scan Folder** — xem danh sách video
3. Chọn/bỏ chọn file muốn tải
4. Bấm **⬇ Tải cả folder**
5. Queue tự động chia 20 file/batch

### Xem tiến độ
- Tab **Tải về**: progress bar + tốc độ MB/s + ETA từng file
- Tab **📋 Hàng đợi**: file đang tải + file đang chờ
- Tab **🕓 Lịch sử**: toàn bộ lịch sử

---

## Cấu trúc file

```
gdrive-downloader-extension/
├── manifest.json           Manifest V3
├── config.js               Cấu hình (Google Sheets Webhook URL)
├── background/
│   └── service_worker.js   Engine tải + queue + GSheets
├── content/
│   └── drive_injector.js   Auto-capture token từ Drive
├── popup/
│   ├── popup.html
│   ├── popup.css
│   └── popup.js
├── utils/
│   ├── drive.js            Parse URL, lấy stream, scan folder
│   ├── gsheets.js          Google Apps Script API client
│   └── queue.js            Queue manager
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```
