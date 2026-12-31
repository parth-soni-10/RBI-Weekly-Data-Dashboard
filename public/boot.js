/* boot.js - start the dashboard's scripts after the first screen has painted.
 *
 * The first screen is complete without them: scripts/build/inject-snapshot.js bakes
 * the numbers, the dates and the change lines into index.html, and the
 * stylesheet carries the layout. What these files add is the live refresh, the
 * tabs, the charts and the component behaviour - work that used to compete with
 * the stylesheet and the font for the first screen's bandwidth (130 KB of
 * script against the 1.6 Mbps mobile profile Lighthouse measures).
 *
 * The trigger is first contentful paint, not `load`: `load` waits for every
 * font and image, and a slow font held it to 898 ms on mobile while the first
 * screen had already painted at 494 ms (Lighthouse run 53001836816). That kept
 * the hero chart blank for an extra 400 ms and pushed Speed Index to 4.2 s.
 *
 * The order is the order the <script> tags had, and it matters:
 *   glide-select, jelly-radio, rubber-segment, analytics-chart, gooey-nav,
 *   time-undo, stepper, fund-widget (before app.js: renderPmCares() fills the
 *   reel and hands it to the kit), dynamic-button, week-changes,
 *   glossary-tip, tab-group, chart-gate (before app.js, which asks it for
 *   charts), app.js, relative-time, squish-switch (after app.js:
 *   initMacroToggle() has already written aria-checked), state-machine,
 *   app-machines.
 *
 * `async = false` on a script added this way keeps that order. `load` and the
 * 2.5 s timer stay as fallbacks, so the dashboard still starts if the browser
 * never reports a paint entry (or a slow image holds the page open, in which
 * case the scripts start no later than 2.5 s after the parse).
 */
(function () {
  var FILES = [
    "glide-select.js",
    "jelly-radio.js",
    "rubber-segment.js",
    "analytics-chart.js",
    "gooey-nav.js",
    "time-undo.js",
    "stepper.js",
    "fund-widget.js",
    "dynamic-button.js",
    "week-changes.js",
    "glossary-tip.js",
    "tab-group.js",
    "chart-gate.js",
    "app.js",
    "relative-time.js",
    "squish-switch.js",
    "state-machine.js",
    "app-machines.js",
  ];

  var started = false;

  function start() {
    if (started) return;
    started = true;
    for (var i = 0; i < FILES.length; i += 1) {
      var el = document.createElement("script");
      el.src = FILES[i];
      el.async = false;
      document.body.appendChild(el);
    }
  }

  function whenPainted(fn) {
    if (typeof PerformanceObserver === "function") {
      try {
        var done = false;
        var po = new PerformanceObserver(function (list) {
          var entries = list.getEntries();
          for (var i = 0; i < entries.length; i += 1) {
            if (entries[i].name === "first-contentful-paint") {
              if (done) return;
              done = true;
              po.disconnect();
              fn();
              return;
            }
          }
        });
        po.observe({ type: "paint", buffered: true });
        return;
      } catch (e) {}
    }
    // No paint timing API: two frames is the first frame after this one paints.
    requestAnimationFrame(function () {
      requestAnimationFrame(fn);
    });
  }

  if (document.readyState === "complete") start();
  else {
    whenPainted(start);
    window.addEventListener("load", start);
    setTimeout(start, 2500);
  }
})();
