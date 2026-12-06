const UPDATE_URL = "https://cdn.jsdelivr.net/gh/AAAMon666/html-to-figma-capture-extension@main/version.json";
const RELEASE_URL_PREFIX = "https://github.com/AAAMon666/html-to-figma-capture-extension/releases/tag/";
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const CURRENT_VERSION = chrome.runtime.getManifest().version;
const DEFAULTS = {
  figmaUpdateReminderEnabled: true,
  figmaUpdateDismissedVersion: "0",
  figmaUpdateCheck: null,
};

let pendingCheck;
let checkController;

function compareVersions(left, right) {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let i = 0; i < 4; i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

function httpsUrl(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch {
    // The release may not have a mirror.
  }
  return null;
}

function readRelease(data) {
  const { version, releaseUrl, mirrorUrl } = data ?? {};
  if (typeof version !== "string" || !/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/.test(version)) {
    return null;
  }
  const parts = version.split(".").map(Number);
  if (parts.some((part) => part > 65535) || parts.every((part) => part === 0)) return null;

  const githubUrl = httpsUrl(releaseUrl);
  const validReleaseUrl = githubUrl === RELEASE_URL_PREFIX + version || githubUrl === RELEASE_URL_PREFIX + "v" + version;
  const downloadUrl = httpsUrl(mirrorUrl) || (validReleaseUrl ? githubUrl : null);
  if (compareVersions(version, CURRENT_VERSION) > 0 && !downloadUrl) return null;
  return { version, downloadUrl };
}

async function getUpdateState() {
  const settings = await chrome.storage.local.get(DEFAULTS);
  const enabled = settings.figmaUpdateReminderEnabled;
  const release = settings.figmaUpdateCheck?.release;
  const latestVersion = release?.version ?? null;
  const hasUpdate = Boolean(latestVersion && compareVersions(latestVersion, CURRENT_VERSION) > 0);
  const showReminder = enabled && hasUpdate &&
    compareVersions(latestVersion, settings.figmaUpdateDismissedVersion) > 0;
  return { enabled, latestVersion, hasUpdate, showReminder, downloadUrl: release?.downloadUrl ?? null };
}

async function updateBadge() {
  const { showReminder } = await getUpdateState();
  await chrome.action.setBadgeText({ text: showReminder ? "新" : "" });
}

async function fetchVersion(previousCheck, controller) {
  const checkedAt = Date.now();
  await chrome.storage.local.set({
    figmaUpdateCheck: { checkedAt, release: previousCheck?.release ?? null },
  });
  if (controller.signal.aborted) return;

  let release = null;
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch(UPDATE_URL, {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: controller.signal,
    });
    if (response.ok) release = readRelease(await response.json());
  } catch {
    // A failed check shows an unknown version and does not interrupt capture.
  } finally {
    clearTimeout(timeout);
  }
  if (controller.signal.reason !== "disabled") {
    await chrome.storage.local.set({ figmaUpdateCheck: { checkedAt, release } });
  }
}

async function checkForUpdates(manual = false) {
  const { figmaUpdateReminderEnabled, figmaUpdateCheck } = await chrome.storage.local.get(DEFAULTS);
  if (!figmaUpdateReminderEnabled) return;
  if (pendingCheck) return pendingCheck;
  if (!manual && Date.now() - (figmaUpdateCheck?.checkedAt ?? 0) < CHECK_INTERVAL_MS) return;

  checkController = new AbortController();
  pendingCheck = fetchVersion(figmaUpdateCheck, checkController).finally(() => {
    checkController = null;
    pendingCheck = null;
  });
  return pendingCheck;
}

function startUpdateCheck() {
  void updateBadge().catch(() => {});
  void checkForUpdates().catch(() => {});
}

chrome.runtime.onInstalled.addListener(startUpdateCheck);
chrome.runtime.onStartup.addListener(startUpdateCheck);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !Object.keys(DEFAULTS).some((key) => key in changes)) return;
  if (changes.figmaUpdateReminderEnabled?.newValue === false) checkController?.abort("disabled");
  void updateBadge().catch(() => {});
});

async function handleUpdateMessage(message) {
  switch (message.action) {
    case "open":
      startUpdateCheck();
      break;
    case "check":
      await checkForUpdates(true);
      break;
    case "toggle":
      await chrome.storage.local.set({ figmaUpdateReminderEnabled: message.enabled === true });
      if (message.enabled) startUpdateCheck();
      break;
    case "dismiss": {
      const state = await getUpdateState();
      if (state.showReminder && state.latestVersion === message.version) {
        await chrome.storage.local.set({ figmaUpdateDismissedVersion: message.version });
      }
      break;
    }
    case "state":
      break;
    default:
      return null;
  }
  return getUpdateState();
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "FIGMA_UPDATE") return;
  handleUpdateMessage(message).then(sendResponse, () => sendResponse(null));
  return true;
});
