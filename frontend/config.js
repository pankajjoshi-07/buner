(function initAppConfig() {
  // When deploying frontend separately (Vercel / Netlify / Cloudflare Pages),
  // paste your deployed backend URL here (no trailing slash), e.g.:
  // Render fallback: 'https://buner-1.onrender.com'
  var DEFAULT_API_BASE_URL = 'https://pichunter-phases-graphical-imaging.trycloudflare.com';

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
      API_BASE_URL: resolved
    },
    window.APP_CONFIG || {}
  );
})();
