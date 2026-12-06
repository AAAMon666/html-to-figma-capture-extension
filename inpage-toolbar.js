(async () => {
  const TOOLBAR_ID = "__figma_capture_toolbar__";
  const CONCURRENCY_KEY = "proxyFetchConcurrency";
  const DEFAULT_CONCURRENCY = "8";
  const ALLOWED_CONCURRENCY = new Set(["4", "6", "8", "10", "12", "16", "20", "infinite"]);

  function normalizeConcurrency(value) {
    const text = String(value ?? "");
    return ALLOWED_CONCURRENCY.has(text) ? text : DEFAULT_CONCURRENCY;
  }

  const initial = await chrome.storage.local.get({
    [CONCURRENCY_KEY]: DEFAULT_CONCURRENCY,
  });

  const previousToolbar = document.getElementById(TOOLBAR_ID);
  previousToolbar?.dispatchEvent(new Event("figma-capture-panel-close"));
  previousToolbar?.remove();
  document.getElementById("__figma_capture_toolbar_style__")?.remove();

  const toolbar = document.createElement("figma-capture-panel");
  toolbar.id = TOOLBAR_ID;
  toolbar.lang = "zh-CN";
  toolbar.dir = "ltr";
  toolbar.setAttribute("data-figma-capture-ignore", "1");
  toolbar.setAttribute("data-h2d-ignore", "true");

  const shadow = toolbar.attachShadow({ mode: "open" });
  const pasteModifier = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl";
  shadow.innerHTML = `
    <style>
      :host {
        all: initial;
        --edge: clamp(12px, 4vw, 20px);
        position: fixed;
        top: var(--edge);
        right: var(--edge);
        z-index: 2147483647;
        display: block;
        width: min(352px, calc(100vw - 2 * var(--edge)));
        color: #252139;
        color-scheme: light;
        font: 400 13px/1.5 Inter, "Segoe UI", "Microsoft YaHei UI", sans-serif;
      }

      *, *::before, *::after { box-sizing: border-box; }
      [hidden] { display: none !important; }
      button, select { font: inherit; }
      button { cursor: pointer; }
      button:focus-visible, select:focus-visible, summary:focus-visible {
        outline: 2px solid #735cf2;
        outline-offset: 3px;
      }

      .panel {
        max-height: calc(100dvh - 2 * var(--edge));
        overflow: auto;
        border: 1px solid #dedbe8;
        border-radius: 16px;
        background: #fff;
        box-shadow: 0 4px 10px #211a3a14, 0 18px 48px #211a3a30;
      }

      .header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 12px 14px 12px 18px;
        background: #242039;
        color: #fff;
      }

      .title {
        margin: 0;
        font-size: 14px;
        font-weight: 650;
        letter-spacing: .01em;
      }

      .close {
        flex: 0 0 auto;
        display: grid;
        place-items: center;
        width: 32px;
        height: 32px;
        padding: 0;
        border: 0;
        border-radius: 8px;
        background: transparent;
        color: #e1daef;
        font-size: 22px;
        line-height: 1;
      }

      .close:hover { background: #ffffff1a; color: #fff; }
      .close:focus-visible { outline-color: #c3b7ff; }

      .body { padding: 16px 16px 0; }

      .target {
        display: flex;
        align-items: baseline;
        gap: 8px;
        margin: 0 0 11px;
        font-size: 12px;
      }

      .target-label { flex-shrink: 0; color: #625d75; }
      .target-name {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-weight: 600;
      }

      .capture {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 9px;
        width: 100%;
        min-height: 44px;
        padding: 10px 14px;
        border: 0;
        border-radius: 9px;
        background: #5540d1;
        color: #fff;
        font-size: 14px;
        font-weight: 650;
        box-shadow: 0 2px 5px #5540d12e;
        transition: background .15s ease, transform .15s ease;
      }

      .capture:not(:disabled):hover { background: #4732bd; }
      .capture:not(:disabled):active { transform: translateY(1px); }
      .capture:disabled { background: #6252b1; box-shadow: none; cursor: default; }

      .spinner {
        display: none;
        width: 14px;
        height: 14px;
        border: 2px solid #ffffff55;
        border-top-color: #fff;
        border-radius: 50%;
        animation: spin .75s linear infinite;
      }

      .capture[aria-busy="true"] .spinner { display: block; }
      @keyframes spin { to { transform: rotate(360deg); } }

      .feedback {
        display: grid;
        align-content: center;
        min-height: 34px;
        margin: 3px 0 9px;
        text-align: center;
      }

      .hint, .status, .selection-hint {
        margin: 0;
        color: #625d75;
        font-size: 12px;
        line-height: 1.6;
      }

      .hint kbd {
        display: inline-block;
        padding: 0 4px;
        border: 1px solid #ddd9e9;
        border-radius: 4px;
        background: #f7f6fa;
        color: #453c61;
        font: 600 10px/1.6 Inter, "Segoe UI", sans-serif;
        vertical-align: 1px;
      }

      .status { overflow-wrap: anywhere; }
      .status[data-tone="error"] { color: #a52240; }
      .status[data-tone="success"] {
        padding: 9px 10px;
        border-radius: 8px;
        background: #edf8f2;
        color: #13724d;
        font-weight: 650;
      }
      .selection-hint { margin-top: 7px; }

      .settings {
        border: 1px solid #e8e4ef;
        border-radius: 10px;
        background: #faf9fd;
      }

      .settings summary {
        padding: 9px 11px;
        border-radius: 9px;
        color: #453c61;
        cursor: pointer;
        font-size: 12px;
        font-weight: 600;
      }

      .settings summary:hover { background: #f2effa; }

      .update-banner {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 3px 8px;
        padding: 8px 14px 8px 18px;
        border-bottom: 1px solid #e8e4ef;
        background: #f4f1ff;
        color: #453591;
        font-size: 12px;
      }

      .update-title { flex: 1 0 auto; font-weight: 650; }
      .update-copy {
        padding: 3px 6px;
        border: 0;
        border-radius: 5px;
        background: transparent;
        color: #4a34bb;
        font-weight: 650;
      }
      .update-copy:hover { background: #e8e1ff; }
      .update-dismiss {
        width: 26px;
        height: 26px;
        border: 0;
        border-radius: 5px;
        background: transparent;
        color: inherit;
        font-size: 18px;
        line-height: 1;
      }
      .update-dismiss:hover { background: #e8e1ff; }
      .update-settings { margin-top: 6px; }
      .update-controls {
        padding: 8px 11px 10px;
        border-top: 1px solid #e8e4ef;
        color: #453c61;
        font-size: 12px;
      }
      .update-toggle { display: flex; align-items: center; gap: 7px; font-weight: 600; }
      .update-toggle input { margin: 0; accent-color: #5540d1; }
      .version-info { margin: 7px 0; }
      .version-info div { display: flex; justify-content: space-between; gap: 8px; }
      .version-info dd { margin: 0; }
      .update-check {
        padding: 4px 9px;
        border: 1px solid #d9d3e5;
        border-radius: 6px;
        background: #fff;
        color: #453c61;
      }
      .update-check:disabled { opacity: .6; cursor: default; }
      .update-feedback, .update-guide { margin: 6px 0 0; }
      .update-feedback:empty { display: none; }
      .update-download { margin-top: 7px; }
      .update-address {
        width: 100%;
        margin-top: 4px;
        padding: 5px 7px;
        border: 1px solid #d9d3e5;
        border-radius: 6px;
        background: #fff;
        color: #453c61;
        font: inherit;
      }

      .concurrency-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 7px 11px;
        border-top: 1px solid #e8e4ef;
        font-weight: 600;
      }

      .concurrency-help {
        display: block;
        color: #625d75;
        font-size: 11px;
        font-weight: 400;
      }

      .concurrency-row select {
        min-width: 68px;
        min-height: 30px;
        padding: 2px 6px;
        border: 1px solid #d9d3e5;
        border-radius: 6px;
        background: #fff;
        color: #352c50;
        font-weight: 500;
      }

      .credit {
        margin: 0;
        padding: 8px 17px 10px;
        color: #706981;
        text-align: right;
        font-size: 11px;
      }

      @media (prefers-reduced-motion: reduce) {
        .capture { transition: none; }
        .spinner { animation: none; }
      }
    </style>

    <section class="panel" aria-labelledby="figmaCaptureTitle">
      <header class="header">
        <h2 class="title" id="figmaCaptureTitle">HTML 转 Figma 助手</h2>
        <button class="close" type="button" title="关闭" aria-label="关闭采集面板">×</button>
      </header>

      <div class="update-banner" hidden>
        <span class="update-title" role="status"></span>
        <button class="update-copy" type="button">复制下载链接</button>
        <button class="update-dismiss" type="button" aria-label="关闭此版本的更新提醒" title="关闭此版本的更新提醒">×</button>
      </div>

      <div class="body">
        <p class="target">
          <span class="target-label">当前页面</span>
          <span class="target-name"></span>
        </p>
        <button class="capture" id="figmaCaptureBtn" type="button">
          <span class="spinner" aria-hidden="true"></span>
          <span class="capture-label">开始采集</span>
        </button>
        <div class="feedback">
          <p class="hint">复制成功后，在 Figma 按 <kbd>${pasteModifier}</kbd> + <kbd>V</kbd></p>
          <p class="status" id="figmaCaptureStatus" role="status"></p>
          <p class="selection-hint" hidden>如果只需要网页的一部分，可以点击上方的「选择元素」。</p>
        </div>

        <details class="settings">
          <summary>图片设置</summary>
          <label class="concurrency-row">
            <span>
              <span id="figmaConcurrencyTitle">同时读取的图片数</span>
              <span class="concurrency-help" id="figmaConcurrencyHelp">用于本地图片和网页漏掉的图</span>
            </span>
            <select id="figmaProxyConcurrency" aria-labelledby="figmaConcurrencyTitle" aria-describedby="figmaConcurrencyHelp">
              <option value="4">4</option>
              <option value="6">6</option>
              <option value="8">8</option>
              <option value="10">10</option>
              <option value="12">12</option>
              <option value="16">16</option>
              <option value="20">20</option>
              <option value="infinite">无限</option>
            </select>
          </label>
        </details>

        <details class="settings update-settings">
          <summary>版本与更新</summary>
          <div class="update-controls">
            <label class="update-toggle">
              <input type="checkbox" checked>
              更新提醒
            </label>
            <dl class="version-info">
              <div><dt>当前版本</dt><dd class="current-version"></dd></div>
              <div><dt>最新版本</dt><dd class="latest-version">未知</dd></div>
            </dl>
            <button class="update-check" type="button">手动检查更新</button>
            <p class="update-feedback" role="status"></p>
            <div class="update-download" hidden>
              <button class="update-copy" type="button">复制下载链接</button>
              <input class="update-address" type="text" aria-label="下载链接" readonly>
              <p class="update-guide">将链接粘贴到浏览器打开。下载新版 ZIP 后解压覆盖原目录，再到扩展管理页点击「重新加载」。</p>
            </div>
          </div>
        </details>
      </div>

      <p class="credit">开发者 Leeshine</p>
    </section>
  `;

  const closeButton = shadow.querySelector(".close");
  const concurrency = shadow.querySelector("#figmaProxyConcurrency");
  const captureButton = shadow.querySelector("#figmaCaptureBtn");
  const captureLabel = shadow.querySelector(".capture-label");
  const targetName = shadow.querySelector(".target-name");
  const hint = shadow.querySelector(".hint");
  const status = shadow.querySelector("#figmaCaptureStatus");
  const selectionHint = shadow.querySelector(".selection-hint");

  function setStatus(text, tone) {
    hint.hidden = Boolean(text);
    status.textContent = text;
    status.dataset.tone = tone;
  }

  const pageTitle = document.title.trim() || location.hostname || "本地 HTML";
  targetName.textContent = pageTitle;
  targetName.title = pageTitle;
  concurrency.value = normalizeConcurrency(initial[CONCURRENCY_KEY]);

  function removeToolbar() {
    stopUpdateControls();
    toolbar.remove();
  }

  closeButton.addEventListener("click", removeToolbar);
  shadow.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !captureButton.disabled && event.target !== concurrency) {
      removeToolbar();
    }
  });

  concurrency.addEventListener("change", async () => {
    const value = normalizeConcurrency(concurrency.value);
    concurrency.value = value;
    await chrome.storage.local.set({ [CONCURRENCY_KEY]: value });
  });

  captureButton.addEventListener("click", async () => {
    targetName.textContent = document.title.trim() || pageTitle;
    targetName.title = targetName.textContent;
    captureButton.disabled = true;
    captureButton.setAttribute("aria-busy", "true");
    captureLabel.textContent = "采集中…";
    setStatus("请保持此页面在前台，等待复制成功。", "busy");

    function showCopied(scope) {
      captureButton.hidden = true;
      captureButton.setAttribute("aria-busy", "false");
      setStatus(
        scope === "element" ? "已复制所选元素，可到 Figma 粘贴" : "已复制整页，可到 Figma 粘贴",
        "success",
      );
      selectionHint.hidden = false;
    }

    const onCopied = (message) => {
      if (message?.type === "FIGMA_CAPTURE_COPIED") showCopied(message.scope);
    };
    chrome.runtime.onMessage.addListener(onCopied);
    try {
      const response = await chrome.runtime.sendMessage({ type: "FIGMA_CAPTURE_START" });
      if (response?.ok) {
        if (status.dataset.tone !== "success") showCopied("page");
      } else {
        setStatus(response?.message || "采集失败。请刷新页面后重试。", "error");
      }
    } catch (error) {
      console.error("Capture failed:", error);
      setStatus("无法连接采集扩展。请刷新页面后重新打开扩展。", "error");
    } finally {
      chrome.runtime.onMessage.removeListener(onCopied);
      selectionHint.hidden = true;
      captureButton.hidden = false;
      captureButton.disabled = false;
      captureButton.setAttribute("aria-busy", "false");
      captureLabel.textContent = "重新采集整页";
    }
  });

  const stopUpdateControls = mountUpdateControls();
  toolbar.addEventListener("figma-capture-panel-close", removeToolbar, { once: true });
  document.body.appendChild(toolbar);

  function mountUpdateControls() {
    const toggle = shadow.querySelector(".update-toggle input");
    const latest = shadow.querySelector(".latest-version");
    const checkButton = shadow.querySelector(".update-check");
    const feedback = shadow.querySelector(".update-feedback");
    const banner = shadow.querySelector(".update-banner");
    const title = shadow.querySelector(".update-title");
    const download = shadow.querySelector(".update-download");
    const address = shadow.querySelector(".update-address");
    const copyButtons = shadow.querySelectorAll(".update-copy");

    let state;
    let checking = false;
    let requestId = 0;
    shadow.querySelector(".current-version").textContent = "v" + chrome.runtime.getManifest().version;

    async function refresh(action = "state", values = {}) {
      const id = ++requestId;
      const next = await chrome.runtime.sendMessage({ type: "FIGMA_UPDATE", action, ...values })
        .catch(() => null);
      if (next && id === requestId) {
        state = next;
        toggle.checked = state.enabled;
        latest.textContent = state.latestVersion ? "v" + state.latestVersion : "未知";
        checkButton.disabled = checking || !state.enabled;
        banner.hidden = !state.showReminder;
        download.hidden = !state.enabled || !state.hasUpdate;
        title.textContent = state.showReminder ? "有新版本 v" + state.latestVersion : "";
        address.value = state.downloadUrl || "";
        if (!state.enabled) feedback.textContent = "";
      }
      return next;
    }

    function onStorageChange(changes, area) {
      if (area !== "local") return;
      if (changes.figmaUpdateCheck || changes.figmaUpdateReminderEnabled || changes.figmaUpdateDismissedVersion) {
        void refresh();
      }
    }

    toggle.addEventListener("change", async () => {
      toggle.disabled = true;
      const next = await refresh("toggle", { enabled: toggle.checked });
      if (!next) toggle.checked = state?.enabled ?? true;
      toggle.disabled = false;
    });

    banner.querySelector(".update-dismiss").addEventListener("click", () => {
      void refresh("dismiss", { version: state.latestVersion });
    });

    async function copyDownloadLink(event) {
      if (!event.isTrusted) return;
      const button = event.currentTarget;
      const url = state?.downloadUrl;
      if (!url) return;

      let copied = false;
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(url);
          copied = true;
        } catch {
          // Use the copy event when the Clipboard API is unavailable.
        }
      }
      if (!copied) {
        const onCopy = (copyEvent) => {
          copyEvent.clipboardData.setData("text/plain", url);
          copyEvent.preventDefault();
          copyEvent.stopImmediatePropagation();
          copied = true;
        };
        window.addEventListener("copy", onCopy, { capture: true, once: true });
        try {
          copied = document.execCommand("copy") && copied;
        } catch {
          copied = false;
        } finally {
          window.removeEventListener("copy", onCopy, true);
        }
      }
      if (copied) {
        button.textContent = "已复制链接";
        setTimeout(() => { button.textContent = "复制下载链接"; }, 1800);
      } else {
        shadow.querySelector(".update-settings").open = true;
        address.focus();
        address.select();
        feedback.textContent = "请按 " + pasteModifier + " + C 复制下载链接。";
      }
    }
    for (const button of copyButtons) button.addEventListener("click", copyDownloadLink);

    checkButton.addEventListener("click", async () => {
      checking = true;
      checkButton.disabled = true;
      feedback.textContent = "正在检查更新…";
      const next = await refresh("check");
      checking = false;
      checkButton.disabled = state?.enabled === false;
      if (state?.enabled === false) return;
      if (!next?.latestVersion) feedback.textContent = "暂时无法检查更新，请稍后重试。";
      else if (next.hasUpdate) feedback.textContent = "发现新版本 v" + next.latestVersion;
      else feedback.textContent = "暂未发现新版本。";
    });

    chrome.storage.onChanged.addListener(onStorageChange);
    void refresh("open");
    return () => {
      requestId++;
      chrome.storage.onChanged.removeListener(onStorageChange);
    };
  }
})();
