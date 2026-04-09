// popup/popup.js — Full UI controller

// ── Helpers ──────────────────────────────────────────────────────────────────

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return (bytes / Math.pow(1024, i)).toFixed(1) + ' ' + units[i];
}

function formatTime(sec) {
  if (!isFinite(sec) || sec < 0) return '--:--';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function sendMsg(type, data = {}) {
  return chrome.runtime.sendMessage({ type, ...data });
}

// ── State ─────────────────────────────────────────────────────────────────────

let cookieMode = 'auto';
let activeDownloads = {};   // id → latest progress
let historyItems = [];      // from localStorage
let folderFiles = [];       // scanned folder items

// ── Init ──────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  initTabs();
  initCookieMode();
  initUrlDetect();
  initActionButtons();
  initAutoStatus();
  loadHistory();
  listenMessages();
  refreshQueueTab();
  loadActiveDownloads(); // Khôi phục danh sách tải khi mở lại popup
});

// ── Tabs ──────────────────────────────────────────────────────────────────────

function initTabs() {
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tab));
      document.querySelectorAll('.tab-content').forEach(c => {
        c.classList.toggle('active', c.id === `tab-${target}`);
        c.classList.toggle('hidden', c.id !== `tab-${target}`);
      });
      if (target === 'history') renderHistory();
      if (target === 'queue')   refreshQueueTab();
    });
  });
}

// ── Cookie Mode ───────────────────────────────────────────────────────────────

function initCookieMode() {
  document.getElementById('mode-auto').addEventListener('click', () => setCookieMode('auto'));
  document.getElementById('mode-manual').addEventListener('click', () => setCookieMode('manual'));
}

function setCookieMode(mode) {
  cookieMode = mode;
  document.getElementById('mode-auto').classList.toggle('active', mode === 'auto');
  document.getElementById('mode-manual').classList.toggle('active', mode === 'manual');
  document.getElementById('auto-status').classList.toggle('hidden', mode !== 'auto');
  document.getElementById('manual-cookie').classList.toggle('hidden', mode !== 'manual');
}

// ── Auto Status (check if Drive connected) ────────────────────────────────────

function initAutoStatus() {
  chrome.cookies.getAll({ domain: '.google.com' }, (cookies) => {
    const hasAuth = cookies.some(c => c.name.includes('SID') || c.name.includes('SSID'));
    const icon = document.getElementById('auto-status-icon');
    const text = document.getElementById('auto-status-text');
    const el   = document.getElementById('auto-status');
    if (hasAuth) {
      icon.textContent = '✅';
      text.textContent = `Cookie tự động (${cookies.length} cookies)`;
      el.classList.add('ok');
    } else {
      icon.textContent = '⚠️';
      text.textContent = 'Chưa đăng nhập Google — chuyển sang thủ công';
      el.classList.add('warn');
    }
  });
}

// ── URL Type Detection ────────────────────────────────────────────────────────

function initUrlDetect() {
  const urlInput  = document.getElementById('drive-url');
  const badge     = document.getElementById('url-type-badge');
  const btnScan   = document.getElementById('btn-scan');
  const btnDl     = document.getElementById('btn-download');

  urlInput.addEventListener('input', () => {
    const urlValue = urlInput.value.trim();
    badge.className = 'badge hidden';
    btnScan.classList.add('hidden');
    folderFiles = [];
    document.getElementById('folder-preview').classList.add('hidden');

    if (!urlValue) return;

    badge.classList.remove('hidden');
    const urls = urlValue.split(/[\s,]+/).map(u => u.trim()).filter(Boolean);

    if (urls.length > 1) {
      badge.textContent = `📦 ${urls.length} Links`;
      badge.className = 'badge folder';
      btnScan.classList.add('hidden');
      btnDl.textContent = '⬇ Tải tất cả';
      
      const btnFast = document.getElementById('btn-download-fast');
      btnFast.style.display = 'block';
      btnFast.textContent = '⚡ TẢI NHANH TẤT CẢ';
    } else {
      const url = urls[0];
      if (url.includes('/folders/')) {
        badge.textContent = '📁 Folder';
        badge.className = 'badge folder';
        btnScan.classList.remove('hidden');
        btnDl.textContent = '⬇ Tải cả folder';
        document.getElementById('btn-download-fast').style.display = 'none';
      } else if (url.includes('/file/d/') || url.includes('?id=') || url.includes('/d/')) {
        badge.textContent = '🎬 Video';
        badge.className = 'badge file';
        btnDl.textContent = '⬇ Tải thường';
        
        const btnFast = document.getElementById('btn-download-fast');
        btnFast.style.display = 'block';
        btnFast.textContent = '⚡ TẢI SIÊU TỐC (x10)';
      }
    }
  });
}

// ── Action Buttons ────────────────────────────────────────────────────────────

function initActionButtons() {
  document.getElementById('btn-detect').addEventListener('click', detectUrl);
  document.getElementById('btn-scan').addEventListener('click', scanFolder);
  document.getElementById('btn-download').addEventListener('click', handleDownload);
  document.getElementById('btn-download-fast').addEventListener('click', handleDownloadFast);
  document.getElementById('btn-cancel-all').addEventListener('click', () => {
    sendMsg('CANCEL_ALL').then(() => refreshQueueTab());
  });
  document.getElementById('btn-clear-history').addEventListener('click', clearHistory);
  document.getElementById('btn-select-all').addEventListener('click', toggleSelectAll);
  
  const openTabBtn = document.getElementById('btn-open-tab');
  if (openTabBtn) {
    if (window.location.search.includes('tab=1')) {
      openTabBtn.style.display = 'none'; // Hide if already in a tab
    } else {
      openTabBtn.addEventListener('click', () => {
        chrome.tabs.create({ url: chrome.runtime.getURL('popup/popup.html?tab=1') });
      });
    }
  }
}

function detectUrl() {
  // Try to get URL from active Drive tab
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (tab && tab.url && tab.url.includes('drive.google.com')) {
      document.getElementById('drive-url').value = tab.url;
      document.getElementById('drive-url').dispatchEvent(new Event('input'));
    }
  });
}

// ── Folder Scan ───────────────────────────────────────────────────────────────

async function scanFolder() {
  const url = document.getElementById('drive-url').value.trim();
  if (!url) return;

  showStatus('⏳ Đang scan folder ...', '');

  const manualCookie = document.getElementById('manual-cookie').value;
  try {
    const result = await sendMsg('SCAN_FOLDER', { driveUrl: url, cookieMode, manualCookie });
    if (result.error) { showStatus(result.error, 'error'); return; }
    folderFiles = result.files;
    renderFolderPreview(result.files);
    showStatus(`✅ Tìm thấy ${result.files.length} video`, 'success');
  } catch (e) {
    showStatus(`❌ ${e.message}`, 'error');
  }
}

function renderFolderPreview(files) {
  const preview  = document.getElementById('folder-preview');
  const countEl  = document.getElementById('folder-count');
  const listEl   = document.getElementById('folder-list');

  countEl.textContent = `${files.length} video (${files.length > 20 ? '20/lần' : 'tất cả'})`;
  listEl.innerHTML = '';

  files.slice(0, 30).forEach(f => {
    const item = document.createElement('div');
    item.className = 'folder-item';
    item.innerHTML = `
      <input type="checkbox" checked data-id="${f.id}" />
      <span class="folder-item-name" title="${esc(f.name)}">${esc(f.name)}</span>
      <span class="folder-item-size">${f.size ? formatBytes(parseInt(f.size)) : ''}</span>
    `;
    listEl.appendChild(item);
  });

  preview.classList.remove('hidden');
}

function toggleSelectAll() {
  const checkboxes = document.querySelectorAll('#folder-list input[type=checkbox]');
  const allChecked = Array.from(checkboxes).every(c => c.checked);
  checkboxes.forEach(c => c.checked = !allChecked);
  document.getElementById('btn-select-all').textContent = allChecked ? 'Chọn tất cả' : 'Bỏ chọn';
}

// ── Main Download Handler ─────────────────────────────────────────────────────

async function handleDownloadFast() {
  if (!('showSaveFilePicker' in window)) {
    alert('Trình duyệt của bạn không hỗ trợ File System API để tải bằng tab! Vui lòng dùng Tải thường.');
    return;
  }

  const urlValue = document.getElementById('drive-url').value.trim();
  const manualCookie = document.getElementById('manual-cookie').value;
  if (!urlValue) { showStatus('Vui lòng nhập URL Google Drive', 'error'); return; }

  const urls = urlValue.split(/[\s,]+/).map(u => u.trim()).filter(Boolean);
  const btn = document.getElementById('btn-download-fast');
  btn.disabled = true;

  try {
    if (urls.length > 1) {
      if (!('showDirectoryPicker' in window)) throw new Error('Trình duyệt không hỗ trợ tải nhiều file trực tiếp (Cần Directory API).');
      showStatus(`⏳ Chọn THƯ MỤC LƯU cho ${urls.length} video...`, '');
      const dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
      
      let successCount = 0;
      for (let i = 0; i < urls.length; i++) {
        const u = urls[i];
        if (u.includes('/folders/')) continue;
        
        showStatus(`⏳ Đang xử lý ${i+1}/${urls.length}...`, '');
        const result = await sendMsg('GET_STREAM_URL', { driveUrl: u, cookieMode, manualCookie });
        if (result.error) continue; // Skip failed

        const head = await fetch(result.url, { method: 'HEAD' });
        const totalBytes = parseInt(head.headers.get('content-length') || '0');
        if (!totalBytes) continue;

        // Create file inside selected directory
        showStatus(`⏳ Bắt đầu tải mục ${i+1}/${urls.length}: ${result.filename}`, '');
        const fileHandle = await dirHandle.getFileHandle(result.filename, { create: true });
        const writable = await fileHandle.createWritable();

        const dlId = 'fast_' + Date.now();
        activeDownloads[dlId] = {
          id: dlId, filename: result.filename, quality: (result.quality || 'auto') + ' ⚡ Batch',
          percent: 0, speedMbps: 0, totalBytes, status: 'downloading', bytesReceived: 0,
          _writable: writable
        };
        renderActiveDownloads();
        
        await runChunkedDownload(result.url, totalBytes, writable, dlId);
        
        // Log to sheets
        sendMsg('LOG_DOWNLOAD', {
          url: u, fileId: u.match(/[-\w]{25,}/)?.[0] || 'unknown_id', filename: result.filename, quality: result.quality || 'auto',
          sizeBytes: totalBytes, avgSpeedMbps: activeDownloads[dlId]?.speedMbps || 0,
          status: 'completed', startedAt: new Date().toISOString(), retries: 0, cookieHint: manualCookie.slice(-8)
        });
        
        successCount++;
      }
      showStatus(`✅ Tải siêu tốc hoàn tất ${successCount}/${urls.length} video!`, 'success');
      return;
    }

    // Single Download
    const result = await sendMsg('GET_STREAM_URL', { driveUrl: urls[0], cookieMode, manualCookie });
    if (result.error) throw new Error(result.error);

    showStatus(`⏳ Chọn nơi lưu file: ${result.filename}`, '');
    const fileHandle = await window.showSaveFilePicker({ suggestedName: result.filename });
    const writable = await fileHandle.createWritable();

    const head = await fetch(result.url, { method: 'HEAD' });
    const totalBytes = parseInt(head.headers.get('content-length') || '0');
    if (!totalBytes) throw new Error('Không thể xác định dung lượng file để chia luồng');

    const dlId = 'fast_' + Date.now();
    activeDownloads[dlId] = {
      id: dlId, filename: result.filename, quality: (result.quality || 'auto') + ' ⚡32x', 
      percent: 0, speedMbps: 0, totalBytes, status: 'downloading', bytesReceived: 0,
      _writable: writable
    };
    renderActiveDownloads();
    showStatus(`🚀 BẮT ĐẦU TẢI SIÊU TỐC: ${result.filename}`, 'success');

    await runChunkedDownload(result.url, totalBytes, writable, dlId);

    sendMsg('LOG_DOWNLOAD', {
      url: urls[0], fileId: urls[0].match(/[-\w]{25,}/)?.[0] || 'unknown_id', filename: result.filename, quality: result.quality || 'auto',
      sizeBytes: totalBytes, avgSpeedMbps: activeDownloads[dlId]?.speedMbps || 0,
      status: 'completed', startedAt: new Date().toISOString(), retries: 0, cookieHint: manualCookie.slice(-8)
    });

    showStatus(`✅ Tải siêu tốc hoàn tất!`, 'success');
  } catch (e) {
    if (e.name !== 'AbortError') showStatus(`❌ ${e.message}`, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function runChunkedDownload(url, totalBytes, writable, dlId) {
  const CHUNK_SIZE = 5 * 1024 * 1024; // 5MB
  const MAX_WORKERS = 32;
  
  const chunks = [];
  for (let start = 0; start < totalBytes; start += CHUNK_SIZE) {
    const end = Math.min(start + CHUNK_SIZE - 1, totalBytes - 1);
    chunks.push({ start, end });
  }

  let bytesReceived = 0;
  const speedSamples = [];

  const runWorker = async () => {
    while (chunks.length > 0) {
      const chunk = chunks.shift();
      try {
        const resp = await fetch(url, { headers: { 'Range': `bytes=${chunk.start}-${chunk.end}` } });
        if (!resp.ok) throw new Error('Fetch failed');
        const buffer = await resp.arrayBuffer();
        
        // Write exactly at correct offset
        await writable.write({ type: 'write', position: chunk.start, data: buffer });
        bytesReceived += buffer.byteLength;
        
        // Calulate speed
        const now = Date.now();
        speedSamples.push({ t: now, b: bytesReceived });
        if (speedSamples.length > 20) speedSamples.shift();
        const s0 = speedSamples[0], s1 = speedSamples[speedSamples.length-1];
        const dt = (s1.t - s0.t) / 1000;
        const speedBps = dt > 0 ? (s1.b - s0.b) / dt : 0;
        
        const d = activeDownloads[dlId];
        if (d && d.status !== 'cancelled') {
          d.percent = Math.round(bytesReceived / totalBytes * 100);
          d.speedMbps = +(speedBps / 1024 / 1024).toFixed(2);
          d.eta = speedBps > 0 ? formatTime((totalBytes - bytesReceived) / speedBps) : '--:--';
          renderActiveDownloads();
        }
      } catch (e) {
        // Simple retry for chunks
        chunks.push(chunk); 
        await new Promise(r => setTimeout(r, 1000));
      }
    }
  };

  const workers = Array.from({ length: MAX_WORKERS }, () => runWorker());
  await Promise.all(workers);
  
  const finalState = activeDownloads[dlId];
  if (finalState && finalState.status !== 'cancelled') {
    finalState.status = 'completed';
    finalState.percent = 100;
    renderActiveDownloads();
  }
  await writable.close();
}

async function handleDownload() {
  const urlValue = document.getElementById('drive-url').value.trim();
  const manualCookie = document.getElementById('manual-cookie').value;

  if (!urlValue) { showStatus('Vui lòng nhập URL Google Drive', 'error'); return; }

  const urls = urlValue.split(/[\s,]+/).map(u => u.trim()).filter(Boolean);
  const btn = document.getElementById('btn-download');
  btn.disabled = true;

  try {
    if (urls.length > 1) {
      showStatus(`⏳ Đang xử lý ${urls.length} link...`, '');
      let added = 0;
      for (const singleUrl of urls) {
        if (singleUrl.includes('/folders/')) continue; // skip folders in multi-paste
        const r = await sendMsg('DOWNLOAD_SINGLE', { driveUrl: singleUrl, cookieMode, manualCookie });
        if (!r.error) added++;
      }
      showStatus(`✅ Đã thêm ${added} video vào hàng đợi!`, 'success');
      refreshQueueTab();
      document.querySelector('.tab[data-tab="queue"]').click();
      return;
    }

    const url = urls[0];

    if (url.includes('/folders/')) {
      // If folder was scanned, get selected IDs
      const checked = Array.from(document.querySelectorAll('#folder-list input[type=checkbox]:checked')).map(c => c.dataset.id);
      showStatus('⏳ Đang thêm vào hàng đợi...', '');
      const result = await sendMsg('DOWNLOAD_FOLDER', {
        driveUrl: url, cookieMode, manualCookie,
        selectedIds: checked.length ? checked : null,
      });
      if (result.error) { showStatus(result.error, 'error'); return; }
      showStatus(`✅ Đã thêm ${result.total} file — batch ${result.batchSize}/lần`, 'success');
      updateQueueBadge(result.total);
    } else {
      showStatus('⏳ Đang lấy stream URL...', '');
      const result = await sendMsg('DOWNLOAD_SINGLE', { driveUrl: url, cookieMode, manualCookie });
      if (result.error) { showStatus(result.error, 'error'); return; }
      showStatus(`✅ Đang tải: ${result.filename} (${result.quality})`, 'success');
    }
  } catch (e) {
    showStatus(`❌ ${e.message}`, 'error');
  } finally {
    if (urls.length <= 1 && !urls[0].includes('/folders/')) btn.disabled = false;
  }
}

// ── Progress Messages from Background ────────────────────────────────────────

function listenMessages() {
  chrome.runtime.onMessage.addListener((msg) => {
    switch (msg.type) {
      case 'DOWNLOAD_PROGRESS':
        activeDownloads[msg.id] = msg;
        // Clean up immediately if completed
        if (['completed','failed','cancelled'].includes(msg.status)) {
           addToHistory(msg);
           delete activeDownloads[msg.id];
        }
        renderActiveDownloads();
        break;

      case 'FOLDER_SCANNED':
        showStatus(`📁 Folder: ${msg.count} video`, 'success');
        break;

      case 'QUEUE_UPDATE':
        updateQueueBadge(msg.pending + msg.active);
        refreshQueueStats(msg);
        break;

      case 'STATUS':
        showStatus(msg.message, '');
        break;
    }
  });
}

// ── Active Downloads Render ───────────────────────────────────────────────────

async function loadActiveDownloads() {
  try {
    const cached = await sendMsg('GET_ACTIVE_DOWNLOADS');
    if (cached) {
      Object.assign(activeDownloads, cached);
      renderActiveDownloads();
    }
  } catch(e){}
}

function renderActiveDownloads() {
  const container = document.getElementById('active-downloads');
  const items = Object.values(activeDownloads);

  container.innerHTML = items.map(d => buildDlCard(d)).join('');

  // Bind cancel buttons
  container.querySelectorAll('.dl-cancel').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      sendMsg('CANCEL_ITEM', { id });
      delete activeDownloads[id];
      renderActiveDownloads();
    });
  });
}

function buildDlCard(d) {
  const pct   = d.percent || 0;
  const speed = d.speedMbps ? `${d.speedMbps} MB/s` : '—';
  const eta   = d.eta || '—';
  const size  = d.totalBytes ? formatBytes(d.totalBytes) : '—';
  const isErr = d.status === 'error' || d.status === 'failed';
  const isOk  = d.status === 'completed';
  const isBusy= ['downloading','resolving','starting','retrying'].includes(d.status);

  const statusLabel = {
    starting:   'Bắt đầu...',
    resolving:  'Đang lấy URL...',
    downloading:'Đang tải',
    retrying:   `Thử lại (${d.retries || 1}/${3})`,
    completed:  '✅ Hoàn tất',
    error:      '❌ Lỗi',
    failed:     '❌ Thất bại',
    cancelled:  '✕ Đã hủy',
  }[d.status] || d.status;

  const fillClass = isErr ? 'danger' : isOk ? 'success' : '';

  return `
  <div class="dl-card" data-id="${esc(d.id)}">
    <div class="dl-card-header">
      <span class="dl-name" title="${esc(d.filename)}">${esc(d.filename)}</span>
      <span class="dl-quality">${esc(d.quality || '—')}</span>
    </div>
    <div class="dl-metrics">
      <div class="dl-metric">
        <span class="dl-metric-val speed${isErr?' danger':isOk?' success':''}">${isErr ? '❌' : isOk ? '✅' : speed}</span>
        <span class="dl-metric-lbl">Tốc độ</span>
      </div>
      <div class="dl-metric">
        <span class="dl-metric-val">${pct}%</span>
        <span class="dl-metric-lbl">Tiến độ</span>
      </div>
      <div class="dl-metric">
        <span class="dl-metric-val">${isOk ? size : eta}</span>
        <span class="dl-metric-lbl">${isOk ? 'Kích thước' : 'ETA'}</span>
      </div>
      <div class="dl-metric">
        <span class="dl-metric-val">${statusLabel}</span>
        <span class="dl-metric-lbl">Trạng thái</span>
      </div>
    </div>
    <div class="progress-bar">
      <div class="progress-fill ${fillClass}" style="width:${pct}%"></div>
    </div>
    ${isBusy ? `<div class="dl-actions"><button class="dl-cancel" data-id="${esc(d.id)}">✕ Hủy</button></div>` : ''}
  </div>`;
}

// ── Queue Tab ─────────────────────────────────────────────────────────────────

async function refreshQueueTab() {
  try {
    const [status, queue] = await Promise.all([
      sendMsg('GET_STATUS'),
      sendMsg('GET_QUEUE'),
    ]);
    if (!status) return;
    refreshQueueStats(status);

    const list = document.getElementById('queue-list');
    const empty = document.getElementById('queue-empty');
    const allItems = [...(queue.active || []), ...(queue.pending || [])];

    empty.classList.toggle('hidden', allItems.length > 0);
    list.innerHTML = allItems.map(item => `
      <div class="dl-card">
        <div class="dl-card-header">
          <span class="dl-name">${esc(item.filename)}</span>
          <span class="dl-status">${queue.active.some(a => a.id === item.id) ? '⬇ Đang tải' : '⏳ Chờ'}</span>
        </div>
      </div>
    `).join('');
  } catch {}
}

function refreshQueueStats(s) {
  document.getElementById('q-active').textContent = s.active || 0;
  document.getElementById('q-pending').textContent = s.pending || 0;
  document.getElementById('q-done').textContent = s.done || 0;
  updateQueueBadge((s.active || 0) + (s.pending || 0));
}

function updateQueueBadge(count) {
  const badge = document.getElementById('queue-badge');
  if (count > 0) {
    badge.textContent = count;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

// ── History ───────────────────────────────────────────────────────────────────

function loadHistory() {
  try {
    historyItems = JSON.parse(localStorage.getItem('dl_history') || '[]');
  } catch { historyItems = []; }
}

function addToHistory(item) {
  historyItems.unshift({ ...item, savedAt: Date.now() });
  if (historyItems.length > 200) historyItems = historyItems.slice(0, 200);
  localStorage.setItem('dl_history', JSON.stringify(historyItems));
  document.getElementById('history-count').textContent = `${historyItems.length} file`;
}

function renderHistory() {
  loadHistory();
  const list  = document.getElementById('history-list');
  const empty = document.getElementById('history-empty');
  document.getElementById('history-count').textContent = `${historyItems.length} file`;

  empty.classList.toggle('hidden', historyItems.length > 0);
  list.innerHTML = historyItems.slice(0, 50).map(h => {
    const statusClass = h.status === 'completed' ? 'completed' : h.status === 'cancelled' ? 'cancelled' : 'failed';
    const statusLabel = { completed: '✅ Xong', failed: '❌ Lỗi', cancelled: '✕ Hủy' }[h.status] || h.status;
    const meta = [
      h.quality,
      h.totalBytes ? formatBytes(h.totalBytes) : null,
      h.speedMbps ? `${h.speedMbps} MB/s` : null,
    ].filter(Boolean).join(' · ');

    return `<div class="hist-item">
      <div class="hist-left">
        <div class="hist-name" title="${esc(h.filename)}">${esc(h.filename)}</div>
        <div class="hist-meta">${esc(meta) || '—'}</div>
      </div>
      <span class="hist-status ${statusClass}">${statusLabel}</span>
    </div>`;
  }).join('');
}

function clearHistory() {
  historyItems = [];
  localStorage.removeItem('dl_history');
  renderHistory();
}

// ── Status Message ─────────────────────────────────────────────────────────────

let statusTimer = null;
function showStatus(msg, type = '') {
  const el = document.getElementById('status-msg');
  el.textContent = msg;
  el.className = `status-msg ${type}`;
  el.classList.remove('hidden');
  clearTimeout(statusTimer);
  if (type === 'success' || type === '') {
    statusTimer = setTimeout(() => el.classList.add('hidden'), 4000);
  }
}

// ── Escape HTML ───────────────────────────────────────────────────────────────
function esc(str) {
  return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
