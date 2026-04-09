// background/service_worker.js — Core download engine & orchestrator
// Loads config and utils via importScripts (non-module SW for better compat)

importScripts('../config.js', '../utils/drive.js', '../utils/gsheets.js', '../utils/queue.js');

// ── State ───────────────────────────────────────────────────────────────────
const dlState = {};     // downloadId → { id, fileId, url, filename, startedAt, retries, speedSamples, lastBytes, cancelled }
const globalActiveDownloads = {}; // Caches latest DOWNLOAD_PROGRESS objects
let capturedToken = null;
let capturedCookie = null;
let cancelledIds = new Set();

// ── Cookie Helper ─────────────────────────────────────────────────────────────
async function getGoogleCookiesFromStore() {
  return new Promise((resolve) => {
    chrome.cookies.getAll({ domain: '.google.com' }, (cookies) => {
      const str = (cookies || []).map(c => `${c.name}=${c.value}`).join('; ');
      resolve(str);
    });
  });
}

function parseCookieInput(input) {
  if (!input) return '';
  const trimmed = input.trim();

  // JSON array format [{"name":"...", "value":"..."}]
  if (trimmed.startsWith('[')) {
    try {
      const arr = JSON.parse(trimmed);
      return arr.map(c => `${c.name}=${c.value}`).join('; ');
    } catch {}
  }

  // Netscape format (tab-separated, 7 columns)
  if (trimmed.split('\n').some(l => l.split('\t').length >= 7)) {
    const cookies = [];
    for (const line of trimmed.split('\n')) {
      if (line.startsWith('#') || !line.trim()) continue;
      const parts = line.split('\t');
      if (parts.length >= 7) cookies.push(`${parts[5].trim()}=${parts[6].trim()}`);
    }
    if (cookies.length) return cookies.join('; ');
  }

  return trimmed;
}

async function buildCookieString(mode, manualCookie) {
  if (mode === 'auto') {
    const fromStore = await getGoogleCookiesFromStore();
    // Merge with any captured cookie from content script
    const base = capturedCookie || fromStore;
    return base;
  }
  return parseCookieInput(manualCookie || '');
}

// ── Speed Tracker ─────────────────────────────────────────────────────────────
function calcSpeed(samples, currentBytes) {
  const now = Date.now();
  samples.push({ t: now, b: currentBytes });
  // Keep last 3 seconds
  const cutoff = now - 3000;
  while (samples.length > 1 && samples[0].t < cutoff) samples.shift();

  if (samples.length < 2) return 0;
  const first = samples[0];
  const last = samples[samples.length - 1];
  const dt = (last.t - first.t) / 1000;
  return dt > 0 ? (last.b - first.b) / dt : 0;
}

// ── Broadcast to popup ────────────────────────────────────────────────────────
function broadcast(msg) {
  if (msg.type === 'DOWNLOAD_PROGRESS') {
    globalActiveDownloads[msg.id] = msg;
    // Clean up completed/failed after a delay (simulated by popup logic)
    if (['completed', 'failed', 'cancelled'].includes(msg.status)) {
       setTimeout(() => { delete globalActiveDownloads[msg.id]; }, 5000);
    }
  }
  chrome.runtime.sendMessage(msg).catch(() => {});
}

// ── Download Single File ───────────────────────────────────────────────────────
async function downloadFile(item, cookieString) {
  const { id, fileId, url, filename, quality } = item;
  const startedAt = new Date().toISOString();
  let retries = 0;

  async function attempt() {
    if (cancelledIds.has(id)) {
      cancelledIds.delete(id);
      queue.complete(id, { status: 'cancelled' });
      await logDownload(buildLogRecord({
        url, fileId, filename, quality,
        sizeBytes: 0, avgSpeedMbps: 0,
        status: 'cancelled', startedAt, finishedAt: new Date().toISOString(), retries,
        cookieHint: cookieString.slice(-8),
      }));
      return;
    }

    broadcast({ type: 'DOWNLOAD_PROGRESS', id, filename, percent: 0, speedMbps: 0, eta: null, status: 'starting' });

    return new Promise((resolve, reject) => {
      const speedSamples = [];
      let lastBytes = 0;
      let bytesReceived = 0;
      let totalBytes = 0;
      let dlId = null;

      chrome.downloads.download(
        { url, filename: sanitizeFilename(ensureVideoExtension(filename)), saveAs: false },
        (downloadId) => {
          if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
          dlId = downloadId;
          dlState[downloadId] = { id, fileId, url, filename, startedAt, retries, speedSamples, lastBytes: 0, quality };
        }
      );

      // Progress listener
      const onChanged = (delta) => {
        if (!dlId || delta.id !== dlId) return;

        if (delta.totalBytes) totalBytes = delta.totalBytes.current;
        if (delta.bytesReceived) {
          bytesReceived = delta.bytesReceived.current;
          const speedBps = calcSpeed(speedSamples, bytesReceived);
          const pct = totalBytes > 0 ? Math.round(bytesReceived / totalBytes * 100) : 0;
          const etaSec = speedBps > 0 && totalBytes > 0 ? (totalBytes - bytesReceived) / speedBps : null;

          broadcast({
            type: 'DOWNLOAD_PROGRESS',
            id, filename, quality,
            percent: pct,
            speedMbps: +(speedBps / 1024 / 1024).toFixed(2),
            speedBps,
            bundleBytes: bytesReceived,
            totalBytes,
            eta: etaSec ? formatEta(etaSec) : null,
            status: 'downloading',
          });
        }

        if (delta.state) {
          const st = delta.state.current;
          if (st === 'complete') {
            chrome.downloads.onChanged.removeListener(onChanged);
            const elapsed = (Date.now() - new Date(startedAt).getTime()) / 1000;
            const avgMbps = elapsed > 0 ? +(bytesReceived / elapsed / 1024 / 1024).toFixed(2) : 0;

            // Verify file size > 0
            chrome.downloads.search({ id: dlId }, async (results) => {
              const dlResult = results && results[0];
              const fileOk = dlResult && dlResult.fileSize > 1024;

              broadcast({
                type: 'DOWNLOAD_PROGRESS',
                id, filename, quality,
                percent: 100,
                speedMbps: avgMbps,
                status: fileOk ? 'completed' : 'error',
                totalBytes: dlResult?.fileSize || bytesReceived,
                eta: null,
              });

              queue.complete(id, { status: fileOk ? 'completed' : 'error', sizeBytes: dlResult?.fileSize || 0, avgMbps });

              await logDownload(buildLogRecord({
                url, fileId, filename, quality,
                sizeBytes: dlResult?.fileSize || bytesReceived,
                avgSpeedMbps: avgMbps,
                status: fileOk ? 'completed' : 'error',
                error: fileOk ? null : 'File size < 1KB after download',
                startedAt, retries,
                cookieHint: cookieString.slice(-8),
              }));

              if (!fileOk && retries < CONFIG.MAX_RETRIES) {
                retries++;
                setTimeout(() => attempt().then(resolve).catch(reject), CONFIG.RETRY_DELAY_MS * retries);
              } else {
                resolve();
              }
            });
          } else if (st === 'interrupted') {
            chrome.downloads.onChanged.removeListener(onChanged);
            const err = delta.error?.current || 'interrupted';
            broadcast({ type: 'DOWNLOAD_PROGRESS', id, filename, status: 'error', error: err, percent: 0, speedMbps: 0, eta: null });

            if (retries < CONFIG.MAX_RETRIES) {
              retries++;
              broadcast({ type: 'DOWNLOAD_PROGRESS', id, filename, status: 'retrying', retries, percent: 0, speedMbps: 0, eta: null });
              setTimeout(() => attempt().then(resolve).catch(reject), CONFIG.RETRY_DELAY_MS * retries);
            } else {
              queue.complete(id, { status: 'failed' });
              logDownload(buildLogRecord({
                url, fileId, filename, quality,
                sizeBytes: 0, avgSpeedMbps: 0,
                status: 'failed', error: err, startedAt, retries,
                cookieHint: cookieString.slice(-8),
              }));
              reject(new Error(err));
            }
          }
        }
      };

      chrome.downloads.onChanged.addListener(onChanged);
    });
  }

  return attempt();
}

function formatEta(sec) {
  if (!isFinite(sec) || sec < 0) return '--:--';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

// ── Process Queue Batch ───────────────────────────────────────────────────────
async function processBatch(batch, cookieString) {
  const sem = new Array(CONFIG.MAX_CONCURRENT_DL).fill(null);
  const tasks = [...batch];

  async function runWorker() {
    while (tasks.length > 0) {
      const item = tasks.shift();
      if (!item) break;
      try {
        await downloadFile(item, cookieString);
      } catch (e) {
        console.error('[SW] Download failed:', item.filename, e.message);
      }
    }
  }

  await Promise.all(sem.map(() => runWorker()));
}

// ── Message Handler ────────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handleMessage(msg, sender).then(sendResponse).catch(e => sendResponse({ error: e.message }));
  return true; // async response
});

async function handleMessage(msg, sender) {
  switch (msg.type) {

    // Content script reports Drive page info
    case 'DRIVE_PAGE_INFO': {
      if (msg.accessToken) capturedToken = msg.accessToken;
      if (msg.pageCookie)  capturedCookie = msg.pageCookie;
      return { ok: true };
    }

    // Download single video
    case 'GET_STREAM_URL': {
      const { driveUrl, cookieMode, manualCookie } = msg;
      const fileId = extractFileId(driveUrl);
      if (!fileId) return { error: 'Không thể trích xuất File ID từ URL' };

      const cookieStr = await buildCookieString(cookieMode, manualCookie);
      const { streams, fileName, errors } = await getVideoStreams(fileId, cookieStr);

      if (streams.length === 0) return { error: `Không tìm thấy stream. ${errors.join(' | ')}` };

      const best = selectBestStream(streams);
      if (!best) return { error: 'Không chọn được luồng chất lượng' };

      const name = ensureVideoExtension(sanitizeFilename(fileName || fileId));
      return { ok: true, url: best.url, filename: name, quality: best.quality };
    }

    case 'DOWNLOAD_SINGLE': {
      const { driveUrl, cookieMode, manualCookie } = msg;
      const fileId = extractFileId(driveUrl);
      if (!fileId) return { error: 'Không thể trích xuất File ID từ URL' };

      const cookieStr = await buildCookieString(cookieMode, manualCookie);
      if (!cookieStr) return { error: 'Cookie trống — hãy nhập cookie hoặc đăng nhập Google Drive' };

      broadcast({ type: 'STATUS', message: 'Đang lấy stream URL...', fileId });

      const { streams, fileName, errors } = await getVideoStreams(fileId, cookieStr);
      if (streams.length === 0) return { error: `Không tìm thấy stream. ${errors.join(' | ')}` };

      const best = selectBestStream(streams);
      const name = ensureVideoExtension(sanitizeFilename(fileName || fileId));

      const item = {
        id:    `${fileId}_${Date.now()}`,
        fileId, url: best.url,
        filename: name,
        quality: best.quality,
      };

      queue.enqueue([item]);
      const batch = queue.nextBatch();
      processBatch(batch, cookieStr); // Fire and forget
      return { ok: true, filename: name, quality: best.quality };
    }

    // Scan folder and queue all videos
    case 'DOWNLOAD_FOLDER': {
      const { driveUrl, cookieMode, manualCookie } = msg;
      const folderId = extractFolderId(driveUrl);
      if (!folderId) return { error: 'Không thể trích xuất Folder ID từ URL' };

      const cookieStr = await buildCookieString(cookieMode, manualCookie);
      if (!cookieStr) return { error: 'Cookie trống' };

      broadcast({ type: 'STATUS', message: 'Đang scan folder...', folderId });

      let files;
      try {
        files = await getFolderContents(folderId, cookieStr, capturedToken);
      } catch (e) {
        return { error: `Lỗi scan folder: ${e.message}` };
      }

      if (!files.length) return { error: 'Folder trống hoặc không có video nào' };

      broadcast({ type: 'FOLDER_SCANNED', count: files.length, files });

      const items = files.map(f => ({
        id:       `${f.id}_${Date.now()}_${Math.random().toString(36).slice(2)}`,
        fileId:   f.id,
        filename: ensureVideoExtension(sanitizeFilename(f.name)),
        url:      null,   // resolved at download time
        quality:  null,
        sizeBytes: parseInt(f.size) || 0,
        driveUrl:  driveUrl,
        cookieStr, // save for batch processing
      }));

      queue.enqueue(items);
      const status = queue.getStatus();
      broadcast({ type: 'QUEUE_UPDATE', ...status });

      // Process first batch
      const batch = queue.nextBatch();
      processBatchWithStreamFetch(batch, cookieStr);
      return { ok: true, total: files.length, batchSize: batch.length };
    }

    // Folder preview only (no download)
    case 'SCAN_FOLDER': {
      const { driveUrl, cookieMode, manualCookie } = msg;
      const folderId = extractFolderId(driveUrl);
      if (!folderId) return { error: 'Không thể trích xuất Folder ID' };

      const cookieStr = await buildCookieString(cookieMode, manualCookie);
      let files;
      try {
        files = await getFolderContents(folderId, cookieStr, capturedToken);
      } catch (e) {
        return { error: `Lỗi: ${e.message}` };
      }
      return { ok: true, files };
    }

    case 'CANCEL_ITEM': {
      cancelledIds.add(msg.id);
      queue.cancel(msg.id);
      return { ok: true };
    }

    case 'CANCEL_ALL': {
      cancelledIds = new Set([...queue.active.map(i => i.id), ...queue.pending.map(i => i.id)]);
      queue.cancelAll();
      return { ok: true };
    }

    case 'GET_STATUS': {
      return queue.getStatus();
    }

    case 'GET_ACTIVE_DOWNLOADS': {
      return globalActiveDownloads;
    }

    case 'LOG_DOWNLOAD': {
      // Ensure payload is mapped to GSheets expected underscore keys
      const record = buildLogRecord(msg.payload);
      logDownload(record).catch(e => console.error('[SW] Forward log error:', e));
      return { ok: true };
    }

    case 'GET_QUEUE': {
      return {
        active:  queue.active,
        pending: queue.pending,
        done:    queue.done.slice(-50),
      };
    }

    default:
      return { error: 'Unknown message type' };
  }
}

// For folder downloads: resolve stream URL at download time
async function processBatchWithStreamFetch(batch, cookieStr) {
  const sem = new Array(CONFIG.MAX_CONCURRENT_DL).fill(null);
  const tasks = [...batch];

  async function runWorker() {
    while (tasks.length > 0) {
      const item = tasks.shift();
      if (!item) break;

      try {
        broadcast({ type: 'DOWNLOAD_PROGRESS', id: item.id, filename: item.filename, status: 'resolving', percent: 0, speedMbps: 0, eta: null });

        const { streams, fileName } = await getVideoStreams(item.fileId, cookieStr);
        if (!streams.length) {
          queue.complete(item.id, { status: 'failed' });
          broadcast({ type: 'DOWNLOAD_PROGRESS', id: item.id, filename: item.filename, status: 'error', error: 'Không tìm thấy stream', percent: 0, speedMbps: 0, eta: null });
          continue;
        }

        const best = selectBestStream(streams);
        const resolvedItem = {
          ...item,
          url:     best.url,
          quality: best.quality,
          filename: ensureVideoExtension(sanitizeFilename(fileName || item.filename)),
        };

        await downloadFile(resolvedItem, cookieStr);
      } catch (e) {
        console.error('[SW] Folder item failed:', item.filename, e.message);
        queue.complete(item.id, { status: 'failed' });
      }
    }
  }

  await Promise.all(sem.map(() => runWorker()));

  // Auto-process next batch if pending
  if (queue.hasPending()) {
    const nextBatch = queue.nextBatch();
    broadcast({ type: 'QUEUE_UPDATE', ...queue.getStatus() });
    processBatchWithStreamFetch(nextBatch, cookieStr);
  }
}
