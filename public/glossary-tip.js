/* Glossary Tip - the dotted glossary terms, rebuilt in plain JS on uispace's
 * Tooltip primitive idea (MIT, uispace.dev/c/tooltip/).
 *
 * It replaces the CSS-only hover bubble: that one never opened for a keyboard
 * or touch reader, and it was clipped inside cards that hide their overflow.
 * One shared tooltip layer now opens on hover, focus or tap, flips above the
 * term when there is no room below, stays inside the viewport, links itself
 * with aria-describedby, and closes on Escape, blur or a press outside.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.GlossaryTip) return;
  var doc = window.document;
  var GAP = 8;
  var EDGE = 8;
  var tip = null;
  var openFor = null;

  /* Pure placement, exposed for tests: below by default, above when there is
     no room below and there is room above, always clamped inside the viewport. */
  function place(rect, size, view) {
    var below = rect.bottom + GAP + size.height <= view.height - EDGE;
    var above = rect.top - GAP - size.height >= EDGE;
    var side = below || !above ? 'bottom' : 'top';
    var top = side === 'bottom' ? rect.bottom + GAP : rect.top - GAP - size.height;
    var left = rect.left + (rect.width || 0) / 2 - size.width / 2;
    var maxLeft = Math.max(EDGE, view.width - size.width - EDGE);
    left = Math.min(Math.max(EDGE, left), maxLeft);
    return { side: side, top: Math.round(top), left: Math.round(left) };
  }

  function ensureTip() {
    if (tip) return tip;
    tip = doc.createElement('div');
    tip.className = 'glossary-tip';
    tip.id = 'glossary-tip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    doc.body.appendChild(tip);
    return tip;
  }

  function position(trigger) {
    if (!tip || !trigger) return;
    var rect = trigger.getBoundingClientRect();
    var size = { width: tip.offsetWidth || 280, height: tip.offsetHeight || 64 };
    var view = { width: window.innerWidth, height: window.innerHeight };
    var at = place(rect, size, view);
    tip.dataset.side = at.side;
    tip.style.left = at.left + 'px';
    tip.style.top = at.top + 'px';
  }

  function onDocDown(e) {
    if (!openFor) return;
    if (e.target === openFor || (tip && tip.contains(e.target))) return;
    hide();
  }
  function onMove() { if (openFor) position(openFor); }

  function hide() {
    if (!openFor) return;
    openFor.removeAttribute('aria-describedby');
    openFor = null;
    if (tip) {
      tip.hidden = true;
      tip.removeAttribute('data-open');
    }
    doc.removeEventListener('pointerdown', onDocDown, true);
    window.removeEventListener('scroll', onMove, true);
    window.removeEventListener('resize', onMove);
  }

  function show(trigger) {
    var text = trigger.getAttribute('data-glossary');
    if (!text) return;
    if (openFor === trigger && tip && !tip.hidden) return;
    if (openFor) openFor.removeAttribute('aria-describedby');
    var el = ensureTip();
    el.textContent = text;
    el.hidden = false;
    el.setAttribute('data-open', '');
    el.dataset.side = 'bottom';
    openFor = trigger;
    trigger.setAttribute('aria-describedby', el.id);
    position(trigger);
    doc.addEventListener('pointerdown', onDocDown, true);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
  }

  function fromTouch(trigger) {
    return !!trigger.__tipTouchAt && Date.now() - trigger.__tipTouchAt < 700;
  }

  function bind(trigger) {
    if (trigger.__glossaryTip) return;
    trigger.__glossaryTip = true;
    if (!trigger.hasAttribute('tabindex')) trigger.setAttribute('tabindex', '0');
    trigger.addEventListener('pointerdown', function (e) {
      if ((e.pointerType || 'mouse') === 'touch') trigger.__tipTouchAt = Date.now();
      else trigger.__tipTouchAt = 0;
    });
    trigger.addEventListener('pointerenter', function (e) {
      if (e.pointerType === 'touch') return;
      show(trigger);
    });
    trigger.addEventListener('pointerleave', function (e) {
      if (e.pointerType === 'touch') return;
      if (openFor === trigger) hide();
    });
    trigger.addEventListener('focus', function () {
      if (fromTouch(trigger)) return; // a tap toggles it in click instead
      show(trigger);
    });
    trigger.addEventListener('blur', function () {
      if (openFor === trigger) hide();
    });
    trigger.addEventListener('click', function () {
      if (fromTouch(trigger)) {
        if (openFor === trigger) hide();
        else show(trigger);
      } else {
        show(trigger);
      }
    });
    trigger.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && openFor === trigger) hide();
    });
  }

  function mount(root) {
    var scope = root || doc;
    var nodes = scope.querySelectorAll ? scope.querySelectorAll('[data-glossary]') : [];
    for (var i = 0; i < nodes.length; i++) bind(nodes[i]);
    return nodes.length;
  }

  window.GlossaryTip = { mount: mount, place: place, hide: hide, version: '1.0.0' };

  function boot() {
    if (!doc || !doc.body) return;
    mount(doc);
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
