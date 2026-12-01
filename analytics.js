/* Estimated foreground time, reported separately from Umami's Visit duration. */
(() => {
  'use strict';

  function trackingDisabled() {
    const dnt = window.doNotTrack || navigator.doNotTrack || navigator.msDoNotTrack;
    if (navigator.globalPrivacyControl || dnt === 1 || dnt === '1' || dnt === 'yes') return true;
    if (window.name === 'umami.disabled' && window.top !== window) return true;
    try {
      return Boolean(window.localStorage.getItem('umami.disabled'));
    } catch {
      // Storage may be unavailable in private browsing; no storage is required.
      return false;
    }
  }

  // Load this file first, then configure Umami's data-before-send with this hook.
  window.beforeSendAnalytics = (_type, payload) => {
    if (location.hostname !== 'w-jiaqi.github.io' || trackingDisabled()) return null;
    const clean = { ...payload };
    for (const key of ['url', 'referrer']) {
      if (typeof clean[key] === 'string') clean[key] = clean[key].replace(/[?#].*$/, '');
    }
    return clean;
  };

  if (location.hostname !== 'w-jiaqi.github.io' || trackingDisabled()) return;

  const pageView = window.crypto?.randomUUID?.() || Math.random().toString(36).slice(2);
  let visibleMilliseconds = 0;
  let visibleSince = null;
  let lastReportedSeconds = 0;
  let timer = null;
  let pageActive = true;

  function measure() {
    if (visibleSince === null) return;
    const now = performance.now();
    visibleMilliseconds += Math.max(0, now - visibleSince);
    visibleSince = now;
  }

  function report() {
    measure();
    const seconds = Math.round(visibleMilliseconds / 1000);
    if (seconds <= lastReportedSeconds || trackingDisabled() ||
        typeof window.umami?.track !== 'function') return;

    // Deduplicate visibilitychange + pagehide. Later totals include missed sends.
    lastReportedSeconds = seconds;
    try {
      Promise.resolve(window.umami.track('Visible time', {
        page_view: pageView,
        visible_seconds: seconds,
      })).catch(() => {});
    } catch {
      // Analytics must never interrupt navigation or the page itself.
    }
  }

  function updateVisibility() {
    const visible = pageActive && document.visibilityState === 'visible' && !document.prerendering;
    if (visible) {
      if (visibleSince !== null) return;
      visibleSince = performance.now();
      timer = setInterval(report, 30000);
    } else {
      measure();
      visibleSince = null;
      if (timer !== null) clearInterval(timer);
      timer = null;
      report();
    }
  }

  document.addEventListener('visibilitychange', updateVisibility);
  document.addEventListener('prerenderingchange', updateVisibility);
  window.addEventListener('pagehide', () => {
    pageActive = false;
    updateVisibility();
  });
  window.addEventListener('pageshow', () => {
    // BFCache restores this in-memory state; the time spent away is excluded.
    pageActive = true;
    updateVisibility();
  });
  updateVisibility();
})();
