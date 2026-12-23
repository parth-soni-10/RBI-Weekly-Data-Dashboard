/* Tab Group - roving keyboard focus for the dashboard's single-choice tab
 * rows, rebuilt in plain JS on uispace's Toggle group idea (MIT,
 * uispace.dev/c/toggle-group/).
 *
 * Each row is one group with one tab stop, on the pressed tab. Arrow keys move
 * focus through the options, Home/End jump to the ends, and Enter/Space presses
 * the focused button natively. Multi-select legend rows (the reserves peer
 * toggles) and the rows already driven by Rubber Segment or Jelly Radio are
 * left to their own components.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.TabGroup) return;
  var doc = window.document;

  function tabsOf(group) {
    return Array.prototype.slice.call(group.querySelectorAll('.tab[aria-pressed]'));
  }

  function isSingleChoice(group) {
    if (!group || group.__tabGroup) return false;
    if (group.hasAttribute('data-rubber-segment') || group.hasAttribute('data-jelly-radio')) return false;
    if (group.id === 'peer-toggles') return false;
    var tabs = tabsOf(group);
    if (tabs.length < 2) return false;
    var pressed = 0;
    for (var i = 0; i < tabs.length; i++) if (tabs[i].getAttribute('aria-pressed') === 'true') pressed += 1;
    return pressed <= 1;
  }

  function sync(group, prefer) {
    var tabs = tabsOf(group);
    if (!tabs.length) return;
    var active = prefer && tabs.indexOf(prefer) >= 0 ? prefer : null;
    if (!active) {
      for (var i = 0; i < tabs.length && !active; i++) {
        if (tabs[i].getAttribute('aria-pressed') === 'true') active = tabs[i];
      }
    }
    if (!active) active = tabs[0];
    for (var k = 0; k < tabs.length; k++) {
      tabs[k].setAttribute('tabindex', tabs[k] === active ? '0' : '-1');
    }
  }

  function enhance(group) {
    if (!isSingleChoice(group)) return false;
    group.__tabGroup = true;
    sync(group);
    group.addEventListener('keydown', function (e) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      var tabs = tabsOf(group);
      var from = tabs.indexOf(e.target);
      if (from < 0) return;
      var to = -1;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') to = (from + 1) % tabs.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') to = (from - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') to = 0;
      else if (e.key === 'End') to = tabs.length - 1;
      if (to < 0) return;
      e.preventDefault();
      tabs[to].focus();
      sync(group, tabs[to]);
    });
    group.addEventListener('focusout', function (e) {
      if (!group.contains(e.relatedTarget)) sync(group);
    });
    // sw() writes aria-pressed on every press; keep the tab stop on the press.
    if (typeof window.MutationObserver === 'function') {
      var mo = new window.MutationObserver(function () { sync(group); });
      mo.observe(group, { subtree: true, attributes: true, attributeFilter: ['aria-pressed'] });
      group.__tabGroupObserver = mo;
    }
    return true;
  }

  function autoInit(root) {
    var scope = root || doc;
    var rows = scope.querySelectorAll ? scope.querySelectorAll('.tab-row') : [];
    var count = 0;
    for (var i = 0; i < rows.length; i++) if (enhance(rows[i])) count += 1;
    return count;
  }

  window.TabGroup = { enhance: enhance, autoInit: autoInit, sync: sync, version: '1.0.0' };

  function boot() {
    if (doc && doc.body) autoInit(doc);
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
