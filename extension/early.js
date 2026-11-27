// Runs before the page is drawn, so a chapter page does not flash white in the black
// theme. content.js takes over once it finds the chapter; without one, this gives up.
(() => {
  'use strict';
  const root = document.documentElement;
  if (!globalThis.ORX_CONFIG.readerPath.test(location.pathname)) return;
  chrome.storage.local.get({ black: false }).then(({ black }) => {
    if (!black || root.hasAttribute('data-orx-black')) return;
    root.setAttribute('data-orx-early', '');
    setTimeout(() => root.removeAttribute('data-orx-early'), 5000);
  });
})();
