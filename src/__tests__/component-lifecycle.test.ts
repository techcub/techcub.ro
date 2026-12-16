import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import config from '@/config/consent.config';

class Control extends EventTarget {
  classList = { add: vi.fn(), remove: vi.fn() };
  setAttribute = vi.fn();
  removeAttribute = vi.fn();
  remove = vi.fn();
  checked = false;
  textContent = '';
  closest() {
    return this;
  }
  click() {
    this.dispatchEvent(new Event('click'));
  }
}

const analytics = readFileSync('src/components/layout/Analytics.astro', 'utf8');
const inline = Array.from(analytics.matchAll(/set:html={`([\s\S]*?)`}/g), (m) => m[1]);
const requests: string[] = [];
const disconnect = vi.fn();
const writes = vi.fn();
const updates = vi.fn();
let nodes: Map<string, Control>;
let button: Control;

function replaceControls(mode = 'strict') {
  button = new Control();
  nodes = new Map(
    [
      'banner',
      'config-data',
      'gcm-map-data',
      'accept-all',
      'decline-all',
      'customize',
      'save-preferences',
      'reopener',
      'settings',
      'analytics',
    ].map((id) => ['consent-' + id, new Control()])
  );
  control('config-data').textContent = JSON.stringify({ ...config, mode });
  control('gcm-map-data').textContent = JSON.stringify({ analytics: ['analytics_storage'] });
}
function control(id: string) {
  return nodes.get('consent-' + id)!;
}
function reload() {
  document.dispatchEvent(new Event('astro:page-load'));
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.clearAllMocks();
  requests.length = 0;
  replaceControls();
  vi.stubGlobal('window', new EventTarget());
  window.addEventListener('consent-updated', updates);
  vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem: writes });
  vi.stubGlobal(
    'MutationObserver',
    class {
      observe() {}
      disconnect = disconnect;
    }
  );
  const insert = (script: { src: string }) => requests.push(script.src);
  vi.stubGlobal(
    'document',
    Object.assign(new EventTarget(), {
      getElementById: (id: string) => nodes.get(id) ?? null,
      querySelectorAll: () => [button],
      querySelector: vi.fn(),
      createElement: () => ({}),
      head: { appendChild: insert },
      getElementsByTagName: () => [{ parentNode: { insertBefore: insert } }],
    })
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('dismisses once per click after repeated loads and binds replacement alerts', async () => {
  await import('../components/ui/feedback/Alert/dismiss-alert');
  reload();
  reload();
  button.click();
  vi.advanceTimersByTime(150);
  expect(button.remove).toHaveBeenCalledTimes(1);
  replaceControls();
  reload();
  button.click();
  vi.advanceTimersByTime(150);
  expect(button.remove).toHaveBeenCalledTimes(1);
});

it('keeps one banner timer, observer and click binding across page loads', async () => {
  await import('../components/ui/overlay/ConsentBanner/consent-banner');
  reload();
  reload();
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(config.showDelay);
  reload();
  expect(control('banner').removeAttribute).toHaveBeenCalledTimes(1);
  expect(disconnect).not.toHaveBeenCalled();
  control('accept-all').click();
  expect(updates).toHaveBeenCalledTimes(1);
  expect(writes).toHaveBeenCalledTimes(1);
});

it('cleans up stale controls and pending timers on replacement and removal', async () => {
  await import('../components/ui/overlay/ConsentBanner/consent-banner');
  const stale = control('accept-all');
  replaceControls();
  reload();
  stale.click();
  expect(writes).not.toHaveBeenCalled();
  expect(disconnect).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(1);
  control('decline-all').click();
  vi.runAllTimers();
  expect(control('banner').removeAttribute).not.toHaveBeenCalled();
  expect(writes).toHaveBeenCalledTimes(1);
  nodes.clear();
  reload();
  expect(disconnect).toHaveBeenCalledTimes(2);
  expect(window).not.toHaveProperty('openConsentSettings', expect.any(Function));
});

for (const provider of ['ga', 'gtm']) {
  function setupProvider() {
    const id = provider === 'ga' ? 'G-MOCK' : 'GTM-MOCK';
    vi.mocked(document.querySelector).mockImplementation((selector) =>
      selector === 'meta[name="' + provider + '-id"]'
        ? ({ getAttribute: () => id } as unknown as Element)
        : null
    );
    const data = new Control();
    data.textContent = JSON.stringify({
      [provider + 'Id']: id,
      analyticsCategoryKey: 'analytics',
      storageKey: config.storageKey,
      configVersion: config.version,
      gcmDefaults: { analytics_storage: 'denied' },
      categoryDefaults: { analytics: false },
      categoryGcmMap: { analytics: ['analytics_storage'] },
    });
    nodes.set('analytics-data', data);
    const defaults = inline.find((code) => code.includes('gcmDefaults'))!;
    const loader = inline.find(
      (code) => code.includes('analyticsCategoryKey') && code.includes('d.' + provider + 'Id')
    )!;
    const run = (code: string) => runInNewContext(code, { document, window, localStorage });
    return {
      start: () => {
        run(defaults);
        run(loader);
      },
      replay: () => run(loader),
    };
  }

  it('shares stored strict consent initialization with the banner for ' + provider, async () => {
    const scripts = setupProvider();
    vi.mocked(localStorage.getItem).mockReturnValue(
      JSON.stringify({ version: config.version, categories: { analytics: true } })
    );
    scripts.start();
    expect(requests).toHaveLength(1);
    await import('../components/ui/overlay/ConsentBanner/consent-banner');
    control('reopener').click();
    control('save-preferences').click();
    scripts.replay();
    expect(requests).toHaveLength(1);
  });
  it(
    'blocks ' + provider + ' until grant and deduplicates subsequent inline execution',
    async () => {
      const scripts = setupProvider();
      scripts.start();
      await import('../components/ui/overlay/ConsentBanner/consent-banner');
      control('decline-all').click();
      expect(requests).toHaveLength(0);
      control('accept-all').click();
      expect(requests).toHaveLength(1);
      scripts.replay();
      replaceControls();
      reload();
      control('accept-all').click();
      expect(requests).toHaveLength(1);
    }
  );
}

it('cancels the old banner before a swap and binds a replaced button once', async () => {
  await import('../components/ui/overlay/ConsentBanner/consent-banner');
  document.dispatchEvent(new Event('astro:before-swap'));
  expect(vi.getTimerCount()).toBe(0);
  expect(disconnect).toHaveBeenCalledTimes(1);
  replaceControls();
  reload();
  const old = control('accept-all');
  nodes.set('consent-accept-all', new Control());
  reload();
  old.click();
  expect(updates).not.toHaveBeenCalled();
  control('accept-all').click();
  expect(updates).toHaveBeenCalledTimes(1);
});

it('leaves script loading to Analytics in Consent Mode v2', async () => {
  replaceControls('consent_mode_v2');
  vi.mocked(document.querySelector).mockReturnValue({
    getAttribute: () => 'G-MOCK',
  } as unknown as Element);
  await import('../components/ui/overlay/ConsentBanner/consent-banner');
  control('accept-all').click();
  expect(updates).toHaveBeenCalledTimes(1);
  expect(requests).toHaveLength(0);
});
