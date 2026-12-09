// ES5 only (webOS 4.4 = Chromium 53).
(function () {
  var status = document.getElementById('status');
  var spinner = document.getElementById('spinner');
  var retry = document.getElementById('retry');
  var hint = document.getElementById('hint');

  function go() {
    if (navigator.onLine === false) {
      status.textContent = 'Your TV is offline.';
      hint.textContent = 'Check the network connection, then press OK to try again.';
      hint.hidden = false;
      spinner.hidden = true;
      retry.hidden = false;
      retry.focus();
      return;
    }
    status.textContent = 'Opening ' + NOVA_CONFIG.siteLabel + '\u2026';
    spinner.hidden = false;
    retry.hidden = true;
    hint.hidden = true;
    window.location.replace(NOVA_CONFIG.siteUrl);
  }

  retry.addEventListener('click', go);
  document.addEventListener('keydown', function (e) {
    if (e.keyCode === 13 && !retry.hidden) { e.preventDefault(); go(); }
    if (e.keyCode === 461 || e.keyCode === 27) { e.preventDefault(); window.close(); }
  });
  window.addEventListener('online', function () { if (!retry.hidden) go(); });

  go();
})();
