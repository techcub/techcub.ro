interface ConsentWindow extends Window {
  dataLayer: Record<string, unknown>[];
  gtag: (...args: unknown[]) => void;
  __consentState: { decided: boolean; categories: Record<string, boolean> } | undefined;
  __consentAnalyticsInjected: boolean | undefined;
  openConsentSettings: (() => void) | undefined;
  openDialog: ((id: string) => void) | undefined;
  closeDialog: ((id: string) => void) | undefined;
}
const w = window as unknown as ConsentWindow;

let activeBanner: { nodes: (HTMLElement | null)[]; dispose: () => void } | undefined;

function disposeBanner() {
  activeBanner?.dispose();
  activeBanner = undefined;
}

function initConsentBanner() {
  const configEl = document.getElementById('consent-config-data');
  const gcmMapEl = document.getElementById('consent-gcm-map-data');
  const banner = document.getElementById('consent-banner');
  const dialogEl = document.getElementById('consent-settings');
  const acceptBtn = document.getElementById('consent-accept-all');
  const declineBtn = document.getElementById('consent-decline-all');
  const customizeBtn = document.getElementById('consent-customize');
  const saveBtn = document.getElementById('consent-save-preferences');
  const reopenerBtn = document.getElementById('consent-reopener');

  // Repeated page loads can retain the whole UI or replace only some controls.
  const nodes = [
    configEl,
    gcmMapEl,
    banner,
    dialogEl,
    acceptBtn,
    declineBtn,
    customizeBtn,
    saveBtn,
    reopenerBtn,
  ];
  if (activeBanner && nodes.every((node, i) => node === activeBanner?.nodes[i])) return;
  disposeBanner();
  if (!configEl || !gcmMapEl || !banner) return;

  const config = JSON.parse(configEl.textContent!);
  const categoryGcmMap = JSON.parse(gcmMapEl.textContent!);
  const STORAGE_KEY = config.storageKey;
  const VERSION = config.version;
  const MODE = config.mode;
  const DELAY = config.showDelay;
  let hideBannerTimeout: ReturnType<typeof setTimeout> | null = null;
  let currentDialogObserver: MutationObserver | null = null;
  const bindController = new AbortController();
  let showBannerTimeout: ReturnType<typeof setTimeout> | undefined;

  // ── Storage helpers ──
  function getStored() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (data && data.version === VERSION) return data;
      return null;
    } catch {
      return null;
    }
  }

  function saveConsent(categories: Record<string, boolean>) {
    const prefs = {
      version: VERSION,
      timestamp: new Date().toISOString(),
      categories: categories,
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      /* ignored */
    }
    return prefs;
  }

  // ── GCM update (dynamic mapping) ──
  function updateGCM(categories: Record<string, boolean>) {
    if (typeof w.gtag !== 'function') {
      w.dataLayer = w.dataLayer || [];
      if (typeof w.gtag !== 'function') {
        w.gtag = function (...args: unknown[]) {
          w.dataLayer.push(args as unknown as Record<string, unknown>);
        };
      }
    }

    const gcm: Record<string, string> = { security_storage: 'granted' };
    Object.keys(categoryGcmMap).forEach(function (catKey) {
      const granted = !!categories[catKey];
      categoryGcmMap[catKey].forEach(function (gcmType: string) {
        gcm[gcmType] = granted ? 'granted' : 'denied';
      });
    });

    w.gtag('consent', 'update', gcm);
  }

  // ── Strict mode: dynamically inject analytics ──
  function injectAnalyticsStrict(categories: Record<string, boolean>) {
    if (MODE !== 'strict') return;
    const analyticsGranted = Object.keys(categoryGcmMap).some(function (catKey) {
      return categoryGcmMap[catKey].indexOf('analytics_storage') !== -1 && categories[catKey];
    });
    if (!analyticsGranted) return;
    if (w.__consentAnalyticsInjected) return;

    const gtmMeta = document.querySelector('meta[name="gtm-id"]');
    const gaMeta = document.querySelector('meta[name="ga-id"]');
    const gtmId = gtmMeta ? gtmMeta.getAttribute('content') : null;
    const gaId = gaMeta ? gaMeta.getAttribute('content') : null;

    if (!gtmId && !gaId) return;
    w.__consentAnalyticsInjected = true;

    if (gtmId) {
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });
      const gtmScript = document.createElement('script');
      gtmScript.async = true;
      gtmScript.src = 'https://www.googletagmanager.com/gtm.js?id=' + gtmId;
      document.head.appendChild(gtmScript);
    } else if (gaId) {
      const gaScript = document.createElement('script');
      gaScript.async = true;
      gaScript.src = 'https://www.googletagmanager.com/gtag/js?id=' + gaId;
      document.head.appendChild(gaScript);
      w.gtag('js', new Date());
      w.gtag('config', gaId);
    }
  }

  // ── Apply consent ──
  function applyConsent(categories: Record<string, boolean>) {
    saveConsent(categories);
    updateGCM(categories);
    injectAnalyticsStrict(categories);

    w.__consentState = { decided: true, categories: categories };
    window.dispatchEvent(
      new CustomEvent('consent-updated', { detail: { categories: categories } })
    );

    hideBanner();
    closeSettings();
    showReopener();
  }

  // ── Banner show/hide ──
  function showBanner() {
    if (hideBannerTimeout) {
      clearTimeout(hideBannerTimeout);
      hideBannerTimeout = null;
    }
    const banner = document.getElementById('consent-banner');
    if (!banner) return;
    banner.removeAttribute('hidden');
    banner.classList.add('consent-banner--visible');
  }

  function hideBanner() {
    clearTimeout(showBannerTimeout);
    if (hideBannerTimeout) {
      clearTimeout(hideBannerTimeout);
      hideBannerTimeout = null;
    }
    const banner = document.getElementById('consent-banner');
    if (!banner) return;
    banner.classList.remove('consent-banner--visible');
    hideBannerTimeout = setTimeout(function () {
      banner.setAttribute('hidden', '');
      hideBannerTimeout = null;
    }, 300);
  }

  // ── Reopener ──
  function showReopener() {
    const btn = document.getElementById('consent-reopener');
    if (btn) btn.classList.add('consent-reopener--visible');
  }

  function hideReopener() {
    const btn = document.getElementById('consent-reopener');
    if (btn) btn.classList.remove('consent-reopener--visible');
  }

  // ── Settings panel (via Dialog API) ──
  function openSettings() {
    const stored = getStored();
    Object.keys(config.categories).forEach(function (key: string) {
      const cb = document.getElementById('consent-' + key) as HTMLInputElement | null;
      if (cb && !config.categories[key].required) {
        cb.checked = stored ? !!stored.categories[key] : config.categories[key].defaultEnabled;
        cb.setAttribute('aria-checked', cb.checked ? 'true' : 'false');
      }
    });

    if (typeof w.openDialog === 'function') {
      w.openDialog('consent-settings');
    }
  }

  function closeSettings() {
    if (typeof w.closeDialog === 'function') {
      w.closeDialog('consent-settings');
    }
  }

  // ── Global API ──
  w.openConsentSettings = openSettings;

  // ── Build categories from toggles ──
  function getCategoriesFromToggles() {
    const cats: Record<string, boolean> = {};
    Object.keys(config.categories).forEach(function (key: string) {
      if (config.categories[key].required) {
        cats[key] = true;
      } else {
        const cb = document.getElementById('consent-' + key) as HTMLInputElement | null;
        cats[key] = cb ? cb.checked : false;
      }
    });
    return cats;
  }

  function buildAllGranted() {
    const cats: Record<string, boolean> = {};
    Object.keys(config.categories).forEach(function (key: string) {
      cats[key] = true;
    });
    return cats;
  }

  function buildAllDenied() {
    const cats: Record<string, boolean> = {};
    Object.keys(config.categories).forEach(function (key: string) {
      cats[key] = config.categories[key].required;
    });
    return cats;
  }

  // ── Initialize ──
  function init() {
    const banner = document.getElementById('consent-banner');
    if (!banner) return;

    banner.setAttribute('hidden', '');

    const stored = getStored();
    if (stored && stored.categories && (!w.__consentState || !w.__consentState.decided)) {
      w.__consentState = { decided: true, categories: stored.categories };
      updateGCM(stored.categories);
      injectAnalyticsStrict(stored.categories);
    }

    const state = w.__consentState;
    if (state && state.decided) {
      showReopener();
      return;
    }

    showBannerTimeout = setTimeout(showBanner, DELAY);
  }

  // ── Re-show banner when Dialog closes without saving ──
  function watchDialogClose() {
    if (!dialogEl) return;

    currentDialogObserver = new MutationObserver(function (mutations) {
      mutations.forEach(function (mutation) {
        if (mutation.type === 'attributes' && mutation.attributeName === 'class') {
          if (dialogEl.classList.contains('hidden')) {
            const state = w.__consentState;
            if (!state || !state.decided) {
              showBanner();
            } else {
              showReopener();
            }
          }
        }
      });
    });
    currentDialogObserver.observe(dialogEl, { attributes: true, attributeFilter: ['class'] });
  }

  // ── Bind event listeners ──
  function bindEvents() {
    const signal = bindController.signal;

    if (acceptBtn)
      acceptBtn.addEventListener(
        'click',
        function () {
          applyConsent(buildAllGranted());
        },
        { signal: signal }
      );

    if (declineBtn)
      declineBtn.addEventListener(
        'click',
        function () {
          applyConsent(buildAllDenied());
        },
        { signal: signal }
      );

    if (customizeBtn)
      customizeBtn.addEventListener(
        'click',
        function () {
          hideBanner();
          openSettings();
        },
        { signal: signal }
      );

    if (saveBtn)
      saveBtn.addEventListener(
        'click',
        function () {
          applyConsent(getCategoriesFromToggles());
        },
        { signal: signal }
      );

    if (reopenerBtn)
      reopenerBtn.addEventListener(
        'click',
        function () {
          hideReopener();
          openSettings();
        },
        { signal: signal }
      );

    watchDialogClose();
  }

  init();
  bindEvents();
  activeBanner = {
    nodes,
    dispose() {
      bindController.abort();
      currentDialogObserver?.disconnect();
      clearTimeout(showBannerTimeout);
      if (hideBannerTimeout !== null) clearTimeout(hideBannerTimeout);
      if (w.openConsentSettings === openSettings) w.openConsentSettings = undefined;
    },
  };
}

document.addEventListener('astro:before-swap', disposeBanner);
initConsentBanner();
document.addEventListener('astro:page-load', initConsentBanner);

export {};
