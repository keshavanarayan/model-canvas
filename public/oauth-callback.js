// OAuth Popup Handler: if loaded with an access token callback, relay token to main window and close.
(function () {
  var hash = window.location.hash || '';
  var search = window.location.search || '';
  if (hash.indexOf('access_token=') === -1 && search.indexOf('access_token=') === -1) {
    return;
  }

  try {
    var rawHash = hash.replace(/^#[!/]?/, '');
    var params = new URLSearchParams(rawHash);
    var token = params.get('access_token');
    if (!token && search) {
      params = new URLSearchParams(search.replace(/^\?/, ''));
      token = params.get('access_token');
    }
    if (!token) return;

    var trimmedToken = token.trim();
    var host = window.location.hostname;
    var isProd = host !== 'localhost' && host !== '127.0.0.1' && host.slice(-6) !== '.local';
    var tokenKey = isProd ? 'prevue_egnyte_token' : 'prevue_egnyte_token_local';
    var tsKey = isProd ? 'prevue_egnyte_token_ts' : 'prevue_egnyte_token_ts_local';
    localStorage.setItem(tokenKey, trimmedToken);
    localStorage.setItem(tsKey, Date.now().toString());

    try {
      var channel = new BroadcastChannel('prevue_oauth_channel');
      channel.postMessage({ type: 'EGNYTE_AUTH_SUCCESS', token: trimmedToken });
      channel.close();
    } catch (_) {}

    if (window.opener) {
      try {
        window.opener.postMessage(
          { type: 'EGNYTE_AUTH_SUCCESS', token: trimmedToken },
          window.location.origin
        );
      } catch (_) {}
    }

    try {
      window.close();
    } catch (_) {}

    window.addEventListener('DOMContentLoaded', function () {
      document.body.innerHTML =
        '<div class="oauth-popup-body"><h3>Signed in to Egnyte!</h3><p class="oauth-popup-message">This window will close automatically.</p></div>';
    });
  } catch (e) {
    console.error('OAuth popup relay error:', e);
  }
})();
