/* Relative Time - the status pill's ticking age, rebuilt in plain JS on
 * uispace's Relative time component idea (MIT, uispace.dev/c/relative-time/).
 *
 * The age changes only when its words change (the next whole minute after the
 * load) and the new words slide in. The exact moment stays in the pill's title
 * tooltip. Reduced motion swaps the words instantly.
 *
 *   RelativeTime.say(el, '5m ago')   // writes only on a real change
 *   RelativeTime.nextDelay(ageMs)    // ms until the next whole-minute change
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.RelativeTime) return;

  function reduced() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function say(el, text) {
    if (!el) return false;
    var next = String(text);
    if ((el.textContent || '') === next) return false;
    if (reduced() || typeof el.replaceChildren !== 'function') {
      el.textContent = next;
      return true;
    }
    var word = window.document.createElement('span');
    word.className = 'rt-word';
    word.textContent = next;
    el.replaceChildren(word);
    return true;
  }

  // Every age label ("just now", "5m ago", "1h 5m ago") changes on a whole
  // minute after the load, so the next tick is that exact boundary.
  function nextDelay(ageMs) {
    var ms = ((ageMs % 60000) + 60000) % 60000;
    return ms === 0 ? 60000 : 60000 - ms;
  }

  window.RelativeTime = { say: say, nextDelay: nextDelay, version: '1.0.0' };
})();
