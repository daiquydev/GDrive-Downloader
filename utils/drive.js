// utils/drive.js — Ported & adapted from download.js Node.js tool

const ITAG_QUALITY = {
  18: '360p', 22: '720p', 37: '1080p', 38: '4K',
  59: '480p', 78: '480p', 82: '360p', 84: '720p', 85: '1080p'
};

const QUALITY_RANK = {
  '4K': 6, 'original': 5, '1080p': 4, 'hd1080': 4,
  '720p': 3, 'hd720': 3, '480p': 2, '360p': 1, 'medium': 1, 'auto': 0
};

// ── URL Parsers ──────────────────────────────────────────────────────────────

function extractFileId(url) {
  const patterns = [
    /\/file\/d\/([a-zA-Z0-9_-]+)/,
    /\/d\/([a-zA-Z0-9_-]+)/,
    /[?&]id=([a-zA-Z0-9_-]+)/,
    /\/open\?id=([a-zA-Z0-9_-]+)/,
  ];
  for (const p of patterns) {
    const m = url.match(p);
    if (m) return m[1];
  }
  return null;
}

function extractFolderId(url) {
  const patterns = [
    /\/folders\/([a-zA-Z0-9_-]+)/,
    /[?&]id=([a-zA-Z0-9_-]+)/,
  ];
  for (const p of patterns) {
    const m = url.match(p);
    if (m) return m[1];
  }
  return null;
}

function isFolder(url) {
  return url.includes('/folders/');
}

// ── HTML Decoder Helpers ─────────────────────────────────────────────────────

function decodeHexEscapes(str) {
  return str
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\\//g, '/');
}

function cleanUrl(url) {
  return decodeHexEscapes(url)
    .replace(/\\u003d/g, '=')
    .replace(/\\u0026/g, '&')
    .replace(/&amp;/g, '&');
}

// ── Stream Extraction from HTML (Method 1) ───────────────────────────────────

function extractStreamsFromHtml(html) {
  const streams = [];
  const seenUrls = new Set();

  function addStream(quality, url) {
    url = cleanUrl(url);
    if (!seenUrls.has(url) && url.includes('videoplayback')) {
      seenUrls.add(url);
      streams.push({ quality, url });
    }
  }

  // fmt_stream_map patterns
  const fmtPatterns = [
    /\["fmt_stream_map","(.*?)"\]/g,
    /"fmt_stream_map"\s*:\s*"(.*?)"/g,
    /fmt_stream_map['"]\s*[:,]\s*['"](.+?)['"]/g,
  ];
  for (const pat of fmtPatterns) {
    let m;
    while ((m = pat.exec(html)) !== null) {
      const decoded = decodeHexEscapes(m[1]).replace(/\\u003d/g, '=').replace(/\\u0026/g, '&');
      for (const pair of decoded.split(',')) {
        const sepIdx = pair.indexOf('|');
        if (sepIdx !== -1) {
          const itag = pair.substring(0, sepIdx);
          const url = pair.substring(sepIdx + 1);
          addStream(ITAG_QUALITY[itag] || `itag-${itag}`, url);
        }
      }
    }
  }

  // Hex-encoded URL patterns
  const hexPatterns = [
    /\\x22(https?:\\x2f\\x2f[^"]*?videoplayback[^"]*?)\\x22/g,
    /\\x22(https?:\\\/\/([^"]*?)videoplayback([^"]*?))\\x22/g,
    /\\x22(https?:\/\/[^"\\]*?videoplayback[^"\\]*?)\\x22/g,
  ];
  for (const pat of hexPatterns) {
    let m;
    while ((m = pat.exec(html)) !== null) addStream('auto', m[1]);
  }

  // Direct URL patterns
  const directPatterns = [
    /"(https?:\/\/[^"]*?videoplayback[^"]*?)"/g,
    /'(https?:\/\/[^']*?videoplayback[^']*?)'/g,
  ];
  for (const pat of directPatterns) {
    let m;
    while ((m = pat.exec(html)) !== null) addStream('auto', m[1]);
  }

  // Array pattern
  const arrayPat = /\[\s*"(https?:\/\/[^"]*?(?:videoplayback|googlevideo)[^"]*?)"/g;
  let am;
  while ((am = arrayPat.exec(html)) !== null) addStream('auto', am[1]);

  return streams;
}

function extractFileNameFromHtml(html) {
  const patterns = [
    /<meta\s+property="og:title"\s+content="([^"]+)"/,
    /<title>\s*(.+?)(?:\s*-\s*Google\s+Drive)?\s*<\/title>/,
    /"title"\s*:\s*"([^"]+)"/,
    /"fileName"\s*:\s*"([^"]+)"/,
  ];
  for (const pat of patterns) {
    const m = html.match(pat);
    if (m) return decodeHexEscapes(m[1]).trim();
  }
  return null;
}

// ── Fetch with Cookie Header ─────────────────────────────────────────────────

async function fetchWithCookie(url, cookieString, extraHeaders = {}) {
  // Note: Chrome Extensions MV3 blocks manual 'Cookie', 'User-Agent', and 'Referer' headers in fetch.
  // Instead, we MUST use credentials: 'include' to rely on the browser's native cookie jar.
  const resp = await fetch(url, {
    headers: extraHeaders,
    credentials: 'include',
  });
  return resp;
}

// ── Method 1: View Page HTML Parsing ────────────────────────────────────────

async function getStreamFromViewPage(fileId, cookieString) {
  const resp = await fetchWithCookie(
    `https://drive.google.com/file/d/${fileId}/view`,
    cookieString
  );
  if (!resp.ok) return { streams: [], fileName: null, error: `HTTP ${resp.status}` };

  const html = await resp.text();

  if (html.includes('ServiceLogin') || html.includes('accounts.google.com/v3/signin')) {
    return { streams: [], fileName: null, error: 'Cookie hết hạn hoặc chưa đăng nhập' };
  }
  if (html.includes('you need access') || html.includes('Request access')) {
    return { streams: [], fileName: null, error: 'Không có quyền truy cập file này' };
  }

  const streams = extractStreamsFromHtml(html);
  const fileName = extractFileNameFromHtml(html);
  return { streams, fileName, error: null };
}

// ── Method 2: get_video_info Endpoint ───────────────────────────────────────

async function getStreamFromVideoInfo(fileId, cookieString) {
  const resp = await fetchWithCookie(
    `https://drive.google.com/get_video_info?docid=${fileId}`,
    cookieString,
    { 'Referer': `https://drive.google.com/file/d/${fileId}/view` }
  );
  if (!resp.ok) return { streams: [], fileName: null };

  const text = await resp.text();
  const params = new URLSearchParams(text);
  const streams = [];

  const fmtMap = params.get('fmt_stream_map');
  if (fmtMap) {
    for (const entry of fmtMap.split(',')) {
      const sepIdx = entry.indexOf('|');
      if (sepIdx !== -1) {
        const itag = entry.substring(0, sepIdx);
        const url = entry.substring(sepIdx + 1);
        streams.push({ quality: ITAG_QUALITY[itag] || `itag-${itag}`, url });
      }
    }
  }

  const fmtUrl = params.get('url_encoded_fmt_stream_map');
  if (fmtUrl) {
    for (const entry of fmtUrl.split(',')) {
      const sp = new URLSearchParams(entry);
      const url = sp.get('url');
      if (url) streams.push({ quality: sp.get('quality') || 'auto', url });
    }
  }

  return { streams, fileName: params.get('title') || null };
}

// ── Method 3: uc?export=download ─────────────────────────────────────────────

async function getStreamFromUcExport(fileId, cookieString) {
  const resp = await fetchWithCookie(
    `https://drive.google.com/u/0/uc?id=${fileId}&export=download`,
    cookieString
  );
  if (resp.ok) {
    const text = await resp.text();
    if (text.includes('text/html')) {
      const m = text.match(/confirm=([a-zA-Z0-9_-]+)/);
      if (m) {
        return {
          streams: [{ quality: 'original', url: `https://drive.google.com/u/0/uc?id=${fileId}&export=download&confirm=${m[1]}` }],
          fileName: null,
        };
      }
    }
    // Might be direct content
    const contentType = resp.headers.get('content-type') || '';
    if (contentType.includes('video')) {
      return {
        streams: [{ quality: 'original', url: `https://drive.google.com/u/0/uc?id=${fileId}&export=download&confirm=t` }],
        fileName: null,
      };
    }
  }
  return { streams: [], fileName: null };
}

// ── Main: Get Best Stream URL ────────────────────────────────────────────────

async function getVideoStreams(fileId, cookieString) {
  let streams = [];
  let fileName = null;
  const errors = [];

  // Method 1: HTML page parsing
  try {
    const r = await getStreamFromViewPage(fileId, cookieString);
    streams = r.streams;
    fileName = r.fileName;
    if (r.error && streams.length === 0) errors.push(r.error);
  } catch (e) {
    errors.push(`Method1: ${e.message}`);
  }

  // Method 2: get_video_info
  if (streams.length === 0) {
    try {
      const r = await getStreamFromVideoInfo(fileId, cookieString);
      streams = r.streams;
      if (!fileName) fileName = r.fileName;
    } catch (e) {
      errors.push(`Method2: ${e.message}`);
    }
  }

  // Method 3: uc?export=download
  if (streams.length === 0) {
    try {
      const r = await getStreamFromUcExport(fileId, cookieString);
      streams = r.streams;
    } catch (e) {
      errors.push(`Method3: ${e.message}`);
    }
  }

  return { streams, fileName, errors };
}

function selectBestStream(streams) {
  if (!streams || streams.length === 0) return null;
  const sorted = [...streams].sort(
    (a, b) => (QUALITY_RANK[b.quality] || 0) - (QUALITY_RANK[a.quality] || 0)
  );
  return sorted[0];
}

// ── Folder Contents (Drive v3 API) ───────────────────────────────────────────

async function getFolderContents(folderId, cookieString, accessToken) {
  const files = [];
  let pageToken = null;

  const headers = accessToken
    ? { 'Authorization': `Bearer ${accessToken}` }
    : {};

  do {
    const q = encodeURIComponent(`'${folderId}' in parents and mimeType contains 'video/' and trashed=false`);
    const fields = encodeURIComponent('nextPageToken,files(id,name,mimeType,size,modifiedTime)');
    let url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=${CONFIG.FOLDER_PAGE_SIZE || 100}&orderBy=name`;
    if (pageToken) url += `&pageToken=${pageToken}`;

    const resp = await fetch(url, {
      headers,
    });

    if (!resp.ok) {
      if (resp.status === 403) {
        throw new Error(`Cách gỡ lỗi: Google yêu cầu xác thực. Bạn hãy mở tab mới, dán link thư mục này vào để truy cập, đợi 2 giây để Extension nhận diện quyền, rồi quay lại dán link tải nha!`);
      }
      throw new Error(`Drive API ${resp.status}: ${await resp.text().catch(() => '')}`);
    }

    const data = await resp.json();
    files.push(...(data.files || []));
    pageToken = data.nextPageToken;
  } while (pageToken);

  return files;
}

// ── Sanitize filename ────────────────────────────────────────────────────────

function sanitizeFilename(name) {
  return (name || 'video').replace(/[<>:"|?*\\/]/g, '_').trim() || 'video';
}

function ensureVideoExtension(name) {
  if (!name) return 'video.mp4';
  return /\.(mp4|mkv|webm|avi|mov|flv)$/i.test(name) ? name : name + '.mp4';
}
