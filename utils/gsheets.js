// utils/gsheets.js — Google Sheets App Script Webhook Client

async function logDownload(record) {
  // Silently skip if Google Sheets webhook URL is not configured
  if (!CONFIG.GSHEETS_WEBHOOK_URL || CONFIG.GSHEETS_WEBHOOK_URL === 'YOUR_WEBAPP_URL_HERE') return;

  try {
    const resp = await fetch(CONFIG.GSHEETS_WEBHOOK_URL, {
      method: 'POST',
      body: JSON.stringify(record),
      headers: {
        'Content-Type': 'text/plain;charset=utf-8', 
      }
    });

    if (!resp.ok) {
      console.warn('[GSheets] Log failed:', resp.status, await resp.text().catch(() => ''));
    } else {
      console.log('[GSheets] Ghi log thành công:', record.filename);
    }
  } catch (e) {
    // Silently fail — logging should never block downloads
    console.warn('[GSheets] Error:', e.message);
  }
}

function buildLogRecord(opts) {
  const {
    url, fileId, filename, sizeBytes, quality,
    avgSpeedMbps, status, error, startedAt, finishedAt, retries, cookieHint,
  } = opts;

  return {
    url,
    file_id:      fileId,
    filename,
    size_bytes:   sizeBytes,
    quality,
    speed_avg_mbps: avgSpeedMbps,
    status,             // 'completed' | 'failed' | 'retried' | 'cancelled'
    error:        error || '',
    started_at:   startedAt,
    finished_at:  finishedAt || new Date().toISOString(),
    retries:      retries || 0,
    token_hint:   cookieHint || '',   // last 8 chars of cookie, for reference only
  };
}
