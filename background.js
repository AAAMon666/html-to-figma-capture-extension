import "./update-reminder.js";

const WORLD = "ISOLATED";
const CAPTURE_FILE = "capture-official.js";
const RUNNER_FILE = "runner.js";
const TOOLBAR_FILE = "inpage-toolbar.js";
const activeCaptures = new Map();

const FIGMA_CAPTURE_CONCURRENCY_KEY = "proxyFetchConcurrency";
const FIGMA_CAPTURE_ALLOWED_CONCURRENCY = new Set([4, 6, 8, 10, 12, 16, 20]);
const FIGMA_CAPTURE_DEFAULT_CONCURRENCY = 8;
const FIGMA_CAPTURE_PROXY_SESSION_KEY = "figmaCaptureProxyAssetCacheV1";
const FIGMA_CAPTURE_PROXY_DIAG_KEY = "figmaCaptureProxyDiagnosticsV1";
const FIGMA_CAPTURE_PROXY_MAX_DIAG = 500;
const FIGMA_CAPTURE_PROXY_CACHE_LIMIT = 6 * 1024 * 1024;
const FIGMA_CAPTURE_PROXY_CACHE_WRITE_DELAY_MS = 200;
const FIGMA_CAPTURE_FETCH_TIMEOUT_MS = 8000;

const figmaProxyQueue = [];
const figmaProxyInFlight = new Map();
const figmaProxyCache = new Map();
let figmaProxyCacheBytes = 0;
let figmaProxyCacheDirty = false;
let figmaProxyCacheWritePending = false;
let figmaProxyActive = 0;
let figmaProxyMaxConcurrency = FIGMA_CAPTURE_DEFAULT_CONCURRENCY;
let figmaProxySessionLoad;
let figmaProxyDiagnostics = [];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function injectScriptFile(tabId, file, frameIds) {
  const target = { tabId };
  if (frameIds) {
    target.frameIds = frameIds;
  }

  return chrome.scripting.executeScript({
    target,
    world: WORLD,
    files: [file],
  });
}

async function findPrototypeFrameId(tabId) {
  const frames = await chrome.webNavigation.getAllFrames({ tabId }).catch(() => []);
  const candidate = frames.find((frame) => {
    try {
      const url = new URL(frame.url || "");
      return /10_appointment_list\.html|pages\/\d+_|pages\/\d|demo_stitch_ai\/pages/i.test(url.href);
    } catch {
      return false;
    }
  });

  return candidate?.frameId ?? null;
}

function isTransientCaptureError(error) {
  return /Frame with ID \d+ was removed|message channel closed|No tab with id|The tab was closed|Extension context invalidated/i.test(
    String(error)
  );
}

function captureErrorMessage(stage, error, url = "") {
  const detail = String(error);
  if (isTransientCaptureError(error)) {
    return "采集已中断。请回到目标页面后重试。";
  }
  if (stage === "tab") {
    return "找不到当前页面。请打开要采集的页面后重试。";
  }
  if (stage === "inject") {
    if ((url.startsWith("file:") || /file:\/\//i.test(detail)) && /access|permission/i.test(detail)) {
      return "无法访问本地文件。请在扩展详情中开启「允许访问文件网址」。";
    }
    return "无法加载采集脚本。请在目标网页刷新后重试，并检查扩展的网站访问权限。";
  }
  if (/clipboard|document is not focused/i.test(detail)) {
    return "写入剪贴板失败。请检查扩展的剪贴板权限，保持目标页面在前台后重试。";
  }
  return "采集页面失败。请等页面加载完成后重试。";
}

function normalizeConcurrency(value) {
  if (value === "infinite" || value === "∞") {
    return Number.POSITIVE_INFINITY;
  }
  const numeric = Number(value);
  if (FIGMA_CAPTURE_ALLOWED_CONCURRENCY.has(numeric)) {
    return numeric;
  }
  return FIGMA_CAPTURE_DEFAULT_CONCURRENCY;
}

function concurrencyLabel() {
  return Number.isFinite(figmaProxyMaxConcurrency)
    ? String(figmaProxyMaxConcurrency)
    : "infinite";
}

async function loadConcurrencyConfig() {
  try {
    const data = await chrome.storage.local.get({
      [FIGMA_CAPTURE_CONCURRENCY_KEY]: String(FIGMA_CAPTURE_DEFAULT_CONCURRENCY),
    });
    figmaProxyMaxConcurrency = normalizeConcurrency(
      data?.[FIGMA_CAPTURE_CONCURRENCY_KEY]
    );
  } catch {
    figmaProxyMaxConcurrency = FIGMA_CAPTURE_DEFAULT_CONCURRENCY;
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (
    area !== "local" ||
    !changes ||
    !changes[FIGMA_CAPTURE_CONCURRENCY_KEY]
  ) {
    return;
  }
  figmaProxyMaxConcurrency = normalizeConcurrency(
    changes[FIGMA_CAPTURE_CONCURRENCY_KEY].newValue
  );
  pumpProxyQueue();
});

function pushDiag(entry) {
  figmaProxyDiagnostics.push({ ts: Date.now(), ...entry });
  if (figmaProxyDiagnostics.length > FIGMA_CAPTURE_PROXY_MAX_DIAG) {
    figmaProxyDiagnostics = figmaProxyDiagnostics.slice(-FIGMA_CAPTURE_PROXY_MAX_DIAG);
  }
  if (chrome?.storage?.session) {
    chrome.storage.session
      .set({ [FIGMA_CAPTURE_PROXY_DIAG_KEY]: figmaProxyDiagnostics })
      .catch(() => {});
  }
}

function cacheProxyAsset(url, payload, fromSession = false) {
  // Base64 is ASCII. Allow for the other strings and each cache entry's overhead.
  const bytes = payload.base64.length + 2 * (url.length + payload.contentType.length) + 256;
  if (bytes > FIGMA_CAPTURE_PROXY_CACHE_LIMIT) return false;

  while (figmaProxyCacheBytes + bytes > FIGMA_CAPTURE_PROXY_CACHE_LIMIT) {
    const [oldestUrl, oldestAsset] = figmaProxyCache.entries().next().value;
    figmaProxyCache.delete(oldestUrl);
    figmaProxyCacheBytes -= oldestAsset.bytes;
  }

  figmaProxyCache.set(url, { payload, bytes, fromSession });
  figmaProxyCacheBytes += bytes;
  return true;
}

function loadProxySession() {
  figmaProxySessionLoad ??= restoreProxySession();
  return figmaProxySessionLoad;
}

async function restoreProxySession() {
  if (!chrome.storage.session) return;
  try {
    const data = await chrome.storage.session.get({
      [FIGMA_CAPTURE_PROXY_SESSION_KEY]: {},
      [FIGMA_CAPTURE_PROXY_DIAG_KEY]: [],
    });
    const assets = Object.entries(data[FIGMA_CAPTURE_PROXY_SESSION_KEY] || {});
    for (const [url, payload] of assets) {
      if (typeof payload?.base64 === "string" && typeof payload.contentType === "string") {
        cacheProxyAsset(url, payload, true);
      }
    }
    figmaProxyDiagnostics = Array.isArray(data[FIGMA_CAPTURE_PROXY_DIAG_KEY])
      ? data[FIGMA_CAPTURE_PROXY_DIAG_KEY]
      : [];
    if (figmaProxyCache.size < assets.length) scheduleProxyCacheWrite();
  } catch {
    // The proxy can still fetch images if session storage is unavailable.
  }
}

function scheduleProxyCacheWrite() {
  if (!chrome.storage.session) return;
  figmaProxyCacheDirty = true;
  if (figmaProxyCacheWritePending) return;
  figmaProxyCacheWritePending = true;

  setTimeout(async () => {
    figmaProxyCacheDirty = false;
    try {
      const assets = Object.fromEntries(
        Array.from(figmaProxyCache, ([url, { payload }]) => [url, payload])
      );
      await chrome.storage.session.set({ [FIGMA_CAPTURE_PROXY_SESSION_KEY]: assets });
    } catch {
      // A failed cache write must not interrupt capture.
    } finally {
      figmaProxyCacheWritePending = false;
      if (figmaProxyCacheDirty) scheduleProxyCacheWrite();
    }
  }, FIGMA_CAPTURE_PROXY_CACHE_WRITE_DELAY_MS);
}

function enqueueProxyTask(task) {
  return new Promise((resolve, reject) => {
    figmaProxyQueue.push({ task, resolve, reject });
    pumpProxyQueue();
  });
}

function pumpProxyQueue() {
  while (figmaProxyActive < figmaProxyMaxConcurrency && figmaProxyQueue.length) {
    const item = figmaProxyQueue.shift();
    figmaProxyActive++;
    Promise.resolve()
      .then(item.task)
      .then(item.resolve, item.reject)
      .finally(() => {
        figmaProxyActive--;
        pumpProxyQueue();
      });
  }
}

function toBase64(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  let binary = "";
  const chunk = 32768;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function proxyFetchAsset(url) {
  await loadProxySession();

  const cached = figmaProxyCache.get(url);
  if (cached) {
    const cacheHit = cached.fromSession ? "session" : "memory";
    cached.fromSession = false;
    figmaProxyCache.delete(url);
    figmaProxyCache.set(url, cached);
    pushDiag({ url, phase: `proxy-cache-${cacheHit}`, ok: true, status: 200 });
    return { ok: true, status: 200, cacheHit, ...cached.payload };
  }

  if (figmaProxyInFlight.has(url)) {
    return figmaProxyInFlight.get(url);
  }

  const promise = enqueueProxyTask(async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FIGMA_CAPTURE_FETCH_TIMEOUT_MS);
      let response;
      try {
        response = await fetch(url, {
          credentials: "omit",
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (!response.ok) {
        pushDiag({
          url,
          phase: "proxy-fetch",
          ok: false,
          status: response.status,
          error: `HTTP_${response.status}`,
        });
        return { ok: false, status: response.status, error: `HTTP_${response.status}` };
      }

      const contentType = response.headers.get("content-type") || "application/octet-stream";
      const base64 = toBase64(await response.arrayBuffer());
      const payload = { contentType, base64 };
      if (cacheProxyAsset(url, payload)) scheduleProxyCacheWrite();
      pushDiag({
        url,
        phase: "proxy-fetch",
        ok: true,
        status: response.status,
        bytes: base64.length,
      });

      return {
        ok: true,
        status: response.status,
        contentType,
        base64,
        cacheHit: "miss",
      };
    } catch (error) {
      const message = String(error);
      pushDiag({ url, phase: "proxy-fetch", ok: false, status: 0, error: message });
      return { ok: false, status: 0, error: message };
    }
  }).finally(() => {
    figmaProxyInFlight.delete(url);
  });

  figmaProxyInFlight.set(url, promise);
  return promise;
}

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id) return;
  if (!tab.url?.startsWith("chrome://")) {
    try {
      await injectScriptFile(tab.id, TOOLBAR_FILE);
      return;
    } catch (error) {
      if (!String(error).includes("Cannot access a chrome:// URL")) {
        if (!isTransientCaptureError(error)) console.error("Toolbar inject failed:", error);
        return;
      }
    }
  }

  await Promise.all([
    chrome.action.setBadgeText({ tabId: tab.id, text: "受限" }),
    chrome.action.setTitle({
      tabId: tab.id,
      title: "请打开网页或本地 HTML 后再采集。Chrome 系统页无法采集。",
    }),
  ]).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "FIGMA_CAPTURE_START") return;
  (async () => {
    let stage = "tab";
    let tab = sender.tab;
    let capture;
    try {
      if (!tab) {
        [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      }
      if (!tab?.id) {
        throw new Error("No active tab to capture");
      }
      if (activeCaptures.has(tab.id)) {
        sendResponse({ ok: false, message: "请先关闭顶部的采集工具条，再开始新的采集。" });
        return;
      }
      capture = { panelDocumentId: sender.documentId };
      activeCaptures.set(tab.id, capture);

      stage = "inject";
      const frameId = await findPrototypeFrameId(tab.id);
      const frameIds = frameId == null ? undefined : [frameId];
      capture.frameId = frameId ?? 0;
      await injectScriptFile(tab.id, CAPTURE_FILE, frameIds);
      await sleep(300);

      stage = "capture";
      const [{ result }] = await injectScriptFile(tab.id, RUNNER_FILE, frameIds);
      if (!result || result.success === false) {
        throw new Error(result?.error || "Capture returned empty result");
      }

      sendResponse({ ok: true });
    } catch (error) {
      if (!isTransientCaptureError(error)) {
        console.error("Capture failed:", error);
      }
      sendResponse({
        ok: false,
        error: String(error),
        message: captureErrorMessage(stage, error, tab?.url),
      });
    } finally {
      if (capture) activeCaptures.delete(tab.id);
    }
  })();
  return true;
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== "FIGMA_CAPTURE_COPIED") return;
  const tabId = sender.tab?.id;
  const capture = activeCaptures.get(tabId);
  if (!capture || capture.frameId !== sender.frameId) return;

  const target = capture.panelDocumentId
    ? { documentId: capture.panelDocumentId }
    : { frameId: 0 };
  chrome.tabs.sendMessage(tabId, msg, target)
    .catch(() => {})
    .finally(() => sendResponse());
  return true;
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== "FIGMA_CAPTURE_FETCH_ASSET" || !msg.url) return;
  (async () => {
    const result = await proxyFetchAsset(msg.url);
    sendResponse({
      ...result,
      diagnostics: {
        phase: "proxy",
        cacheHit: result.cacheHit || null,
        queueDepth: figmaProxyQueue.length,
        activeRequests: figmaProxyActive,
        maxConcurrency: concurrencyLabel(),
      },
    });
  })();
  return true;
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== "FIGMA_CAPTURE_GET_DIAGNOSTICS") return;
  (async () => {
    await loadProxySession();
    sendResponse({
      ok: true,
      diagnostics: {
        generatedAt: new Date().toISOString(),
        queueDepth: figmaProxyQueue.length,
        activeRequests: figmaProxyActive,
        inFlight: figmaProxyInFlight.size,
        maxConcurrency: concurrencyLabel(),
        failures: figmaProxyDiagnostics.filter((x) => x && x.ok === false),
      },
    });
  })();
  return true;
});

loadConcurrencyConfig();
