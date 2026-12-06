/* Explicit state for the RBI dashboard's own flows.
 *
 *   feed       idle -> fetching -> ready | error    setStatus()
 *   freshness  fresh <-> stale                      renderFreshness()
 *   section    dashboard | table | compare | ...    showSection()
 *   theme      light <-> dark                       data-theme on <html>
 *
 * The dashboard already has all four; it just spells them in classes and text.
 * Reading them back is enough - nothing here can change what the page does.
 */
(function () {
  'use strict';

  var SM = window.StateMachine;
  if (!SM) return;

  var root = document.documentElement;
  var dot = document.getElementById('status-dot');
  var pill = document.getElementById('status-pill');
  var nav = document.querySelector('.nav-links');

  /* 1. setStatus() writes the class on the dot and the word in the pill. */
  if (dot) {
    SM.mirror('feed', {
      initial: 'idle',
      states: {
        idle: { on: { START: 'fetching' } },
        fetching: { on: { RESOLVE: 'ready', FAIL: 'error' } },
        ready: { on: { START: 'fetching', FAIL: 'error' } },
        error: { on: { RETRY: 'fetching', RESOLVE: 'ready' } }
      },
      read: function () {
        var classes = ' ' + dot.className + ' ';
        if (classes.indexOf(' running ') !== -1) return 'fetching';
        if (classes.indexOf(' done ') !== -1) return 'ready';
        if (classes.indexOf(' error ') !== -1) return 'error';
        return 'idle';
      },
      watch: { el: dot, options: { attributes: true, attributeFilter: ['class'] } }
    }, dot);
  }

  /* 2. The pill turns amber past the stale window; that class is the state. */
  if (pill) {
    SM.mirror('freshness', {
      initial: 'fresh',
      states: {
        fresh: { on: { AGE: 'stale' } },
        stale: { on: { REFRESH: 'fresh' } }
      },
      read: function () {
        return pill.classList.contains('stale') ? 'stale' : 'fresh';
      },
      watch: { el: pill, options: { attributes: true, attributeFilter: ['class'] } }
    }, pill);
  }

  /* 3. One section at a time. The state list comes from the document, so a
        section added to the markup needs no change here. */
  if (nav) {
    var sections = [];
    var nodes = document.querySelectorAll('.section[id^="sec-"]');
    for (var i = 0; i < nodes.length; i++) sections.push(nodes[i].id.slice(4));

    if (sections.length) {
      var sectionStates = {};
      sections.forEach(function (name) {
        sectionStates[name] = { on: { NAVIGATE: '*' } };
      });

      function currentSection() {
        var active = document.querySelector('.section.active');
        if (!active || active.id.indexOf('sec-') !== 0) return sections[0];
        var name = active.id.slice(4);
        return sections.indexOf(name) === -1 ? sections[0] : name;
      }

      SM.mirror('section', {
        initial: currentSection(),
        states: sectionStates,
        read: currentSection,
        listen: function (sync) {
          var sectionsRoot = document.querySelector('.sections') || document.body;
          new MutationObserver(sync).observe(sectionsRoot, { attributes: true, attributeFilter: ['class'], subtree: true });
        }
      }, nav);
    }
  }

  /* 4. Theme, settled by theme-init.js before first paint. */
  SM.mirror('theme', {
    initial: root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light',
    states: {
      light: { on: { TOGGLE: 'dark', DARK: 'dark' } },
      dark: { on: { TOGGLE: 'light', LIGHT: 'light' } }
    },
    read: function () {
      return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    },
    watch: { el: root, options: { attributes: true, attributeFilter: ['data-theme'] } }
  }, root);
})();
