/* Pick the theme before first paint to avoid a flash.
 *
 * The choice is stored under `rbi-theme` as `light` or `dark`. No stored value
 * means automatic: the page follows the operating system's colour scheme. The
 * site control cycles automatic -> the opposite theme -> the other explicit
 * theme -> automatic, so every state survives a reload (automatic is the
 * absence of the key). The resolved theme is on <html data-theme="..."> and
 * the chosen mode on <html data-theme-mode="...">; both blocks in styles.css
 * override the same tokens, so components never branch on the theme.
 */
(function () {
  var KEY = 'rbi-theme';
  var root = document.documentElement;
  var mq = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function readMode() {
    try {
      var v = localStorage.getItem(KEY);
      return v === 'light' || v === 'dark' || v === 'auto' ? v : 'auto';
    } catch (e) { return 'auto'; }
  }
  function resolve(mode) {
    if (mode === 'light' || mode === 'dark') return mode;
    return mq && mq.matches ? 'dark' : 'light';
  }
  function apply(mode) {
    root.dataset.themeMode = mode;
    root.dataset.theme = resolve(mode);
    return root.dataset.theme;
  }
  function emit() {
    if (typeof window.dispatchEvent === 'function' && typeof window.CustomEvent === 'function') {
      try {
        window.dispatchEvent(new window.CustomEvent('rbi-themechange', {
          detail: { mode: root.dataset.themeMode, theme: root.dataset.theme }
        }));
      } catch (e) {}
    }
  }

  var api = {
    key: KEY,
    getMode: readMode,
    getTheme: function () { return root.dataset.theme === 'dark' ? 'dark' : 'light'; },
    resolve: resolve,
    set: function (mode) {
      if (mode !== 'light' && mode !== 'dark' && mode !== 'auto') mode = 'auto';
      try {
        if (mode === 'auto') localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, mode);
      } catch (e) {}
      return apply(mode);
    }
  };
  window.RBITheme = api;
  apply(readMode());

  function onSystemChange() {
    if (readMode() !== 'auto') return;
    apply('auto');
    emit();
  }
  if (mq && typeof mq.addEventListener === 'function') mq.addEventListener('change', onSystemChange);
  else if (mq && typeof mq.addListener === 'function') mq.addListener(onSystemChange);
})();
