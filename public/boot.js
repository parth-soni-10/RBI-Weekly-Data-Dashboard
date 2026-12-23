/* boot.js - start the dashboard's scripts after the first screen has painted.
 *
 * The first screen is complete without them: scripts/build/inject-snapshot.js bakes
 * the numbers, the dates and the change lines into index.html, and the
 * stylesheet carries the layout. What these files add is the live refresh, the
 * tabs, the charts and the component behaviour - work that used to compete with
 * the stylesheet and the font for the first screen's bandwidth (130 KB of
 * script against the 1.6 Mbps mobile profile Lighthouse measures).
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
 * `async = false` on a script added this way keeps that order. The timer is a
 * floor, not the trigger: a slow image must not hold the dashboard hostage, so
 * the scripts start 2.5 s after the parse at the latest.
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

  if (document.readyState === "complete") start();
  else {
    window.addEventListener("load", start);
    setTimeout(start, 2500);
  }
})();
