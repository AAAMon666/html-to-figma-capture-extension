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

  document.getElementById(TOOLBAR_ID)?.remove();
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
      </div>

      <p class="credit">开发者 Zhou_e</p>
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

  closeButton.addEventListener("click", () => toolbar.remove());
  shadow.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !captureButton.disabled && event.target !== concurrency) {
      toolbar.remove();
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

  document.body.appendChild(toolbar);
})();
