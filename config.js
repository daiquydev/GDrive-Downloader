// Google Sheets App Script Webhook URL
// Setup: Google Sheets -> Extensions -> Apps Script -> Deploy as Web App -> Anyone
const CONFIG = {
  GSHEETS_WEBHOOK_URL: 'https://script.google.com/macros/s/AKfycbwBuDaxWVzlwFc6TyF3SZbHXBylNeHiiNMRjS4XtRc9SORyPq5Omzj6VtAFpyCWxnVX/exec', // e.g. "https://script.google.com/macros/s/.../exec"


  // Cấu hình tải
  BATCH_SIZE:              20,    // số file tối đa xử lý mỗi batch
  MAX_RETRIES:             3,     // retry mỗi file khi lỗi
  RETRY_DELAY_MS:          2000,  // delay giữa các lần retry
  MAX_CONCURRENT_DL:       3,     // số file tải song song cùng lúc
  FOLDER_PAGE_SIZE:        100,   // số file lấy mỗi trang khi scan folder

  // User-Agent
  UA: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};
