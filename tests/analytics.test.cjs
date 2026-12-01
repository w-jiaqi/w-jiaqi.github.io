const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'analytics.js'), 'utf8');

function harness(options = {}) {
  let now = 0;
  let nextTimer = 0;
  const timers = new Map();
  const calls = [];
  const storage = new Map(options.disabled ? [['umami.disabled', '1']] : []);
  const target = () => {
    const listeners = new Map();
    return {
      addEventListener(type, callback) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(callback);
      },
      emit(type, event = {}) {
        for (const callback of listeners.get(type) || []) callback(event);
      },
    };
  };
  const document = Object.assign(target(), {
    visibilityState: options.hidden ? 'hidden' : 'visible',
    prerendering: Boolean(options.prerendering),
  });
  const navigator = {
    doNotTrack: options.dnt,
    globalPrivacyControl: options.gpc,
  };
  const tracker = {
    track(name, data) {
      calls.push({ name, data: JSON.parse(JSON.stringify(data)) });
      if (options.sendThrows) throw new Error('Tracker failed');
      return options.sendRejects ? Promise.reject(new Error('Network failed')) : Promise.resolve();
    },
  };
  const window = Object.assign(target(), {
    name: options.frameDisabled ? 'umami.disabled' : '',
    crypto: { randomUUID: () => 'page-load-id' },
    localStorage: {
      getItem(key) {
        if (options.storageThrows) throw new Error('Storage denied');
        return storage.get(key) || null;
      },
    },
    umami: options.blocked ? undefined : tracker,
  });
  window.top = options.frameDisabled ? {} : window;
  const context = vm.createContext({
    window, document, navigator,
    location: { hostname: options.hostname ?? 'w-jiaqi.github.io' },
    performance: { now: () => now },
    setInterval(callback, delay) {
      const id = ++nextTimer;
      timers.set(id, { callback, delay, next: now + delay });
      return id;
    },
    clearInterval: id => timers.delete(id),
  });
  vm.runInContext(source, context);
  return {
    calls, document, window, navigator, storage, timers,
    installTracker() { window.umami = tracker; },
    advance(milliseconds) {
      const end = now + milliseconds;
      while (true) {
        const due = [...timers.values()].filter(timer => timer.next <= end)
          .sort((a, b) => a.next - b.next)[0];
        if (!due) break;
        now = due.next;
        due.next += due.delay;
        due.callback();
      }
      now = end;
    },
    visibility(state) {
      document.visibilityState = state;
      document.emit('visibilitychange');
    },
  };
}

test('checkpoints report cumulative visible seconds without generating pageviews', () => {
  const h = harness();
  h.advance(29999);
  assert.equal(h.calls.length, 0);
  h.advance(1);
  h.advance(30000);
  assert.deepEqual(h.calls, [30, 60].map(seconds => ({
    name: 'Visible time',
    data: { page_view: 'page-load-id', visible_seconds: seconds },
  })));
});

test('hidden time is excluded and visibilitychange plus pagehide reports only once', () => {
  const h = harness();
  h.advance(5000);
  h.visibility('hidden');
  h.window.emit('pagehide', { persisted: true });
  h.advance(300000);
  assert.equal(h.timers.size, 0);
  assert.deepEqual(h.calls.map(call => call.data.visible_seconds), [5]);
  h.window.emit('pageshow', { persisted: true });
  assert.equal(h.timers.size, 0);
  h.visibility('visible');
  h.advance(12000);
  h.visibility('hidden');
  assert.deepEqual(h.calls.map(call => call.data.visible_seconds), [5, 17]);
});

test('BFCache restores the same page total even without visibilitychange', () => {
  const h = harness();
  h.advance(12000);
  h.window.emit('pagehide', { persisted: true });
  h.advance(600000);
  h.window.emit('pageshow', { persisted: true });
  h.visibility('visible');
  assert.equal(h.timers.size, 1);
  h.advance(18000);
  h.window.emit('pagehide', { persisted: true });
  assert.deepEqual(h.calls.map(call => call.data.visible_seconds), [12, 30]);
  assert.ok(h.calls.every(call => call.data.page_view === 'page-load-id'));
});

test('initially hidden and prerendered documents start timing only when shown', () => {
  for (const options of [{ hidden: true }, { prerendering: true }]) {
    const h = harness(options);
    h.advance(120000);
    assert.equal(h.calls.length, 0);
    assert.equal(h.timers.size, 0);
    h.document.prerendering = false;
    h.document.visibilityState = 'visible';
    h.document.emit(options.prerendering ? 'prerenderingchange' : 'visibilitychange');
    h.advance(15000);
    h.visibility('hidden');
    assert.equal(h.calls[0].data.visible_seconds, 15);
  }
});

test('unchanged rounded totals do not produce duplicate events', () => {
  const h = harness();
  h.advance(10400);
  h.visibility('hidden');
  h.visibility('visible');
  h.advance(20);
  h.visibility('hidden');
  h.window.emit('pagehide');
  assert.deepEqual(h.calls.map(call => call.data.visible_seconds), [10]);
});

test('local previews and opt-outs install no reporting timer', () => {
  for (const options of [
    { hostname: 'localhost' }, { hostname: '' }, { hostname: 'example.com' },
    { dnt: '1' }, { dnt: 1 }, { dnt: 'yes' }, { gpc: true },
    { disabled: true }, { frameDisabled: true },
  ]) {
    const h = harness(options);
    h.advance(60000);
    h.visibility('hidden');
    h.window.emit('pagehide');
    assert.equal(h.timers.size, 0, JSON.stringify(options));
    assert.equal(h.calls.length, 0, JSON.stringify(options));
  }
});

test('a blocked tracker stays quiet and a delayed tracker can begin reporting', () => {
  const h = harness({ blocked: true });
  h.advance(60000);
  assert.equal(h.calls.length, 0);
  h.installTracker();
  h.advance(30000);
  assert.deepEqual(h.calls.map(call => call.data.visible_seconds), [90]);
});

test('privacy preferences are checked again before every send', () => {
  for (const optOut of [
    h => { h.navigator.globalPrivacyControl = true; },
    h => { h.navigator.doNotTrack = '1'; },
    h => h.storage.set('umami.disabled', '1'),
  ]) {
    const h = harness();
    h.advance(5000);
    optOut(h);
    h.advance(30000);
    h.visibility('hidden');
    assert.equal(h.calls.length, 0);
  }
});

test('denied storage does not break analytics or require a persistent identifier', () => {
  const h = harness({ storageThrows: true });
  h.advance(30000);
  assert.equal(h.calls[0].data.visible_seconds, 30);
  assert.equal(h.storage.size, 0);
});

test('failed sends remain nonblocking and later checkpoints retain cumulative time', async () => {
  for (const options of [{ sendThrows: true }, { sendRejects: true }]) {
    const h = harness(options);
    h.advance(60000);
    h.visibility('hidden');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(h.calls.map(call => call.data.visible_seconds), [30, 60]);
  }
});

test('removing the tracker after initialization fails quietly', () => {
  const h = harness();
  h.window.umami = undefined;
  h.advance(60000);
  h.visibility('hidden');
  assert.equal(h.calls.length, 0);
});

test('the before-send hook suppresses every event type on previews and opt-outs', () => {
  for (const options of [
    { hostname: 'localhost' }, { dnt: '1' }, { gpc: true }, { disabled: true },
  ]) {
    const h = harness(options);
    for (const type of ['event', 'identify', 'performance']) {
      assert.equal(h.window.beforeSendAnalytics(type, { url: '/' }), null);
    }
  }
  const h = harness();
  h.navigator.globalPrivacyControl = true;
  assert.equal(h.window.beforeSendAnalytics('event', { url: '/' }), null);
});

test('the before-send hook removes URL queries and fragments without changing the input', () => {
  const h = harness();
  const payload = {
    website: 'public-website-id',
    url: '/?token=private#fragment',
    referrer: 'https://example.com/page?secret=private#fragment',
    name: 'Visible time',
    data: { page_view: 'page-load-id', visible_seconds: 30 },
  };
  const result = h.window.beforeSendAnalytics('event', payload);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    ...payload, url: '/', referrer: 'https://example.com/page',
  });
  assert.equal(payload.url, '/?token=private#fragment');
});
