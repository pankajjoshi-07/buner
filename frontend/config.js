(function initAppConfig() {
  // When deploying frontend separately (Vercel / Netlify / Cloudflare Pages),
  // paste your deployed backend URL here (no trailing slash), e.g.:
  // Render fallback: 'https://buner-1.onrender.com'
  var DEFAULT_API_BASE_URL = 'https://traffic-every-ebooks-submitting.trycloudflare.com';
  var FALLBACK_API_BASE_URL = 'https://buner-1.onrender.com';

  var params = new URLSearchParams(window.location.search);
  var queryApi = params.get('api');
  if (queryApi !== null) {
    var trimmed = queryApi.trim().replace(/\/+$/, '');
    if (trimmed) localStorage.setItem('burner.api_base', trimmed);
    else localStorage.removeItem('burner.api_base');
  }

  var saved = localStorage.getItem('burner.api_base') || '';
  var resolved = (saved || DEFAULT_API_BASE_URL).replace(/\/+$/, '');

  window.APP_CONFIG = Object.assign(
    {
      API_BASE_URL: resolved,
      FALLBACK_API_BASE_URL: FALLBACK_API_BASE_URL
    },
    window.APP_CONFIG || {}
  );
})();
