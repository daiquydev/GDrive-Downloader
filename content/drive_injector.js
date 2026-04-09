// content/drive_injector.js
// Runs on drive.google.com pages — extracts access token & cookies

(function () {
  // ── Extract access token from page globals ──────────────────────────────
  function findAccessToken() {
    // Method A: look for DS_user_info or GAPI data embedded in page
    const scripts = Array.from(document.querySelectorAll('script:not([src])'));
    for (const s of scripts) {
      const text = s.textContent;

      // Look for authorization_code or access_token patterns
      const patterns = [
        /"access_token"\s*:\s*"([^"]+)"/,
        /'access_token'\s*:\s*'([^']+)'/,
        /\baccessToken\s*=\s*["']([^"']+)["']/,
        /Authorization\s*:\s*["']Bearer\s+([^"']+)["']/,
      ];

      for (const pat of patterns) {
        const m = text.match(pat);
        if (m && m[1].length > 20) return m[1];
      }
    }

    // Method B: gapi / google.accounts
    try {
      if (window.gapi && window.gapi.auth && window.gapi.auth.getToken) {
        const t = window.gapi.auth.getToken();
        if (t && t.access_token) return t.access_token;
      }
    } catch {}

    return null;
  }

  // ── Get cookie string for google.com ───────────────────────────────────
  function getPageCookies() {
    return document.cookie || '';
  }

  // ── Detect current page context ────────────────────────────────────────
  function getPageContext() {
    const url = location.href;
    const folderMatch = url.match(/\/folders\/([a-zA-Z0-9_-]+)/);
    const fileMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);

    return {
      type: folderMatch ? 'folder' : fileMatch ? 'file' : 'other',
      id:   folderMatch?.[1] || fileMatch?.[1] || null,
      url,
    };
  }

  // ── Report to extension ────────────────────────────────────────────────
  function reportToExtension() {
    const token  = findAccessToken();
    const ctx    = getPageContext();
    const cookie = getPageCookies();

    chrome.runtime.sendMessage({
      type:        'DRIVE_PAGE_INFO',
      accessToken: token,
      pageCookie:  cookie,
      pageContext: ctx,
    }).catch(() => {});
  }

  // Run on load and after SPA navigation
  reportToExtension();

  let lastUrl = location.href;
  new MutationObserver(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      setTimeout(reportToExtension, 800);
    }
  }).observe(document.body, { subtree: true, childList: true });
})();
