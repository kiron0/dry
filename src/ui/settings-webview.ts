import { randomBytes } from "node:crypto";

import * as vscode from "vscode";

import { defaultDryConfig, normalizeDryConfig } from "../core/config";
import type { DryConfig } from "../core/types";

function getNonce(): string {
  return randomBytes(16).toString("hex");
}

function renderSettingsWebview(settings: DryConfig): string {
  const nonce = getNonce();
  const boot = JSON.stringify(settings).replace(/</g, "\\u003c");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';" />
  <title>DRY settings</title>
  <style nonce="${nonce}">
    :root {
      --accent: #4da8ff;
      --accent-hover: #74bbff;
      --on-accent: #05090f;
      --text-1: var(--vscode-foreground);
      --text-2: var(--vscode-descriptionForeground);
      --divider: var(--vscode-widget-border, var(--vscode-panel-border, rgb(128 128 128 / 25%)));
      --surface: var(--vscode-editorWidget-background);
      --focus: var(--vscode-focusBorder);
      --ease: cubic-bezier(0.16, 1, 0.3, 1);
    }
    .vscode-light, .vscode-high-contrast-light { --accent: #0a6abf; --accent-hover: #07579f; --on-accent: #ffffff; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 40px 24px;
      color: var(--text-1);
      background: var(--vscode-editor-background);
      font-family: var(--vscode-font-family);
      font-size: 14px;
      line-height: 22px;
    }
    main { max-width: 720px; margin: 0 auto; }
    h1 { margin: 0; font-size: 32px; font-weight: 500; line-height: 40px; letter-spacing: -0.02em; }
    .intro { margin: 8px 0 24px; color: var(--text-2); }
    .intro strong { color: var(--text-1); }
    .panel { border: 1px solid var(--divider); border-radius: 14px; background: var(--surface); overflow: hidden; }
    .field {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 240px;
      gap: 8px 32px;
      align-items: center;
      padding: 20px;
    }
    .field + .field { border-top: 1px solid var(--divider); }
    .field.stacked { grid-template-columns: minmax(0, 1fr); }
    .label { display: block; font-weight: 500; }
    .hint { margin: 2px 0 0; color: var(--text-2); font-size: 13px; line-height: 20px; }
    .range { display: flex; align-items: center; gap: 12px; }
    .range output { min-width: 2ch; text-align: right; font-family: var(--vscode-editor-font-family); font-variant-numeric: tabular-nums; }
    input[type="range"] { flex: 1; min-width: 0; height: 24px; margin: 0; accent-color: var(--accent); }
    .switch {
      justify-self: end;
      position: relative;
      width: 40px;
      height: 24px;
      min-height: 0;
      padding: 0;
      border: 1px solid var(--vscode-checkbox-border, var(--divider));
      border-radius: 12px;
      background: var(--vscode-checkbox-background, transparent);
    }
    .switch::after {
      content: "";
      position: absolute;
      top: 3px;
      left: 3px;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: var(--text-2);
      transition: transform 160ms var(--ease);
    }
    .switch[aria-checked="true"] { border-color: var(--accent); background: var(--accent); }
    .switch[aria-checked="true"]::after { background: var(--on-accent); transform: translateX(16px); }
    textarea {
      width: 100%;
      min-height: 156px;
      padding: 12px;
      resize: vertical;
      border: 1px solid var(--vscode-input-border, var(--divider));
      border-radius: 10px;
      color: var(--vscode-input-foreground);
      background: var(--vscode-input-background);
      font-family: var(--vscode-editor-font-family);
      font-size: 13px;
      line-height: 22px;
    }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 20px; }
    button {
      min-height: 40px;
      padding: 0 16px;
      border: 0;
      border-radius: 10px;
      color: var(--vscode-button-secondaryForeground);
      background: var(--vscode-button-secondaryBackground);
      font: inherit;
      font-weight: 500;
      cursor: pointer;
      transition: background-color 160ms var(--ease);
    }
    button:hover { background: var(--vscode-button-secondaryHoverBackground); }
    button.primary { color: var(--on-accent); background: var(--accent); }
    button.primary:hover { background: var(--accent-hover); }
    button:disabled { opacity: 0.6; cursor: default; }
    :focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .status { margin-left: auto; color: var(--text-2); }
    .vscode-high-contrast button, .vscode-high-contrast-light button { border: 1px solid var(--vscode-contrastBorder); }
    @media (max-width: 560px) {
      .field:not(.toggle) { grid-template-columns: minmax(0, 1fr); }
      .field.toggle { grid-template-columns: minmax(0, 1fr) auto; }
    }
    @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
  </style>
</head>
<body>
  <main>
    <h1>DRY settings</h1>
    <p class="intro"><strong>D</strong>on’t <strong>R</strong>epeat <strong>Y</strong>ourself. Choose what counts as a duplicate and which files are scanned.</p>
    <div class="panel">
      <div class="field toggle">
        <div>
          <span class="label" id="normalizedLabel">Find renamed copies</span>
          <p class="hint" id="normalizedHint">Also match blocks that differ only in comments, literals, or names.</p>
        </div>
        <button id="toggleNormalized" type="button" class="switch" role="switch" aria-labelledby="normalizedLabel" aria-describedby="normalizedHint"></button>
      </div>
      <div class="field">
        <div>
          <label class="label" for="minLines">Minimum lines</label>
          <p class="hint" id="minHint">Shorter blocks are ignored. Blank lines do not count.</p>
        </div>
        <div class="range">
          <input id="minLines" type="range" min="3" max="20" step="1" aria-describedby="minHint" />
          <output id="minLinesValue" for="minLines"></output>
        </div>
      </div>
      <div class="field">
        <div>
          <label class="label" for="maxLines">Maximum lines</label>
          <p class="hint" id="maxHint">Longer duplicates are split into blocks of this size.</p>
        </div>
        <div class="range">
          <input id="maxLines" type="range" min="3" max="60" step="1" aria-describedby="maxHint" />
          <output id="maxLinesValue" for="maxLines"></output>
        </div>
      </div>
      <div class="field stacked">
        <div>
          <label class="label" for="excludeLines">Excluded paths</label>
          <p class="hint" id="excludeHint">One glob per line. Leave empty to use the defaults.</p>
        </div>
        <textarea id="excludeLines" spellcheck="false" aria-describedby="excludeHint"></textarea>
      </div>
    </div>
    <div class="actions">
      <button class="primary" id="saveBtn" type="button">Save</button>
      <button id="scanBtn" type="button">Save and scan</button>
      <button id="resetBtn" type="button">Reset to defaults</button>
      <span id="status" class="status" role="status"></span>
    </div>
  </main>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const defaults = ${JSON.stringify(defaultDryConfig).replace(/</g, "\\u003c")};
    const draft = vscode.getState();
    let state = draft || ${boot};
    let isDirty = Boolean(draft);
    let statusTimer;

    const byId = (id) => document.getElementById(id);
    const ui = {
      toggleNormalized: byId("toggleNormalized"),
      minLines: byId("minLines"),
      maxLines: byId("maxLines"),
      minLinesValue: byId("minLinesValue"),
      maxLinesValue: byId("maxLinesValue"),
      excludeLines: byId("excludeLines"),
      saveBtn: byId("saveBtn"),
      resetBtn: byId("resetBtn"),
      scanBtn: byId("scanBtn"),
      status: byId("status"),
    };

    function splitTopLevel(value) {
      const parts = [];
      let depth = 0;
      let current = "";
      for (const char of value) {
        if (char === "," && depth === 0) {
          parts.push(current);
          current = "";
          continue;
        }
        if (char === "{") depth += 1;
        if (char === "}") depth -= 1;
        if (depth < 0) return null;
        current += char;
      }
      parts.push(current);
      return parts.map((part) => part.trim()).filter(Boolean);
    }

    function parseExcludeGlob(glob) {
      const value = String(glob || "").trim();
      const inner = value.startsWith("{") && value.endsWith("}") ? splitTopLevel(value.slice(1, -1)) : null;
      return inner || (value ? [value] : []);
    }

    function toExcludeGlob(lines) {
      const clean = lines.map((line) => line.trim()).filter(Boolean);
      if (clean.length === 0) return defaults.excludeGlob;
      return clean.length === 1 ? clean[0] : "{" + clean.join(",") + "}";
    }

    function renderValues() {
      ui.toggleNormalized.setAttribute("aria-checked", String(Boolean(state.enableNormalizedDetection)));
      ui.minLines.value = String(state.minLines);
      ui.maxLines.value = String(state.maxLines);
      ui.minLinesValue.textContent = String(state.minLines);
      ui.maxLinesValue.textContent = String(state.maxLines);
    }

    function render() {
      renderValues();
      ui.excludeLines.value = parseExcludeGlob(state.excludeGlob).join("\\n");
    }

    function markDirty() {
      isDirty = true;
      vscode.setState(state);
      showStatus("Not saved", true);
    }

    function accept(settings) {
      state = settings;
      isDirty = false;
      vscode.setState(undefined);
      render();
    }

    function showStatus(text, isPersistent) {
      clearTimeout(statusTimer);
      ui.status.textContent = text;
      if (!isPersistent) {
        statusTimer = setTimeout(() => { ui.status.textContent = ""; }, 2400);
      }
    }

    function setBusy(isBusy) {
      ui.saveBtn.disabled = isBusy;
      ui.scanBtn.disabled = isBusy;
      ui.resetBtn.disabled = isBusy;
    }

    function send(type, payload, text) {
      setBusy(true);
      showStatus(text, true);
      vscode.postMessage({ type, payload });
    }

    ui.toggleNormalized.addEventListener("click", () => {
      state = { ...state, enableNormalizedDetection: !state.enableNormalizedDetection };
      renderValues();
      markDirty();
    });
    ui.minLines.addEventListener("input", () => {
      const minLines = Number(ui.minLines.value);
      state = { ...state, minLines, maxLines: Math.max(minLines, state.maxLines) };
      renderValues();
      markDirty();
    });
    ui.maxLines.addEventListener("input", () => {
      const maxLines = Number(ui.maxLines.value);
      state = { ...state, maxLines, minLines: Math.min(maxLines, state.minLines) };
      renderValues();
      markDirty();
    });
    ui.excludeLines.addEventListener("input", () => {
      state = { ...state, excludeGlob: toExcludeGlob(ui.excludeLines.value.split(/\\r?\\n/)) };
      markDirty();
    });

    ui.saveBtn.addEventListener("click", () => send("save", state, "Saving"));
    ui.scanBtn.addEventListener("click", () => send("scan", state, "Scanning"));
    ui.resetBtn.addEventListener("click", () => send("save", defaults, "Resetting"));

    window.addEventListener("message", (event) => {
      const message = event.data;
      if (!message || typeof message.type !== "string") return;
      if (message.type === "settings" && !isDirty) {
        state = message.payload;
        render();
      }
      if (message.type === "saved") {
        accept(message.payload);
        setBusy(false);
        showStatus("Saved");
      }
      if (message.type === "scan-done") {
        accept(message.payload);
        setBusy(false);
        showStatus("Scan complete");
      }
      if (message.type === "error") {
        setBusy(false);
        showStatus(String(message.payload || "Something went wrong"), true);
      }
    });

    render();
    if (isDirty) showStatus("Not saved", true);
    vscode.postMessage({ type: "ready" });
  </script>
</body>
</html>`;
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function registerSettingsUiCommand(
  getSettings: () => DryConfig,
  onSave: (settings: DryConfig) => Promise<void>,
  onScan: (settings: DryConfig) => Promise<void>,
): vscode.Disposable {
  let panel: vscode.WebviewPanel | undefined;

  const pushSettings = (): void => {
    void panel?.webview.postMessage({ type: "settings", payload: getSettings() });
  };

  const handleMessage = async (message: { type?: unknown; payload?: unknown } | undefined): Promise<void> => {
    if (message?.type === "ready") {
      pushSettings();
      return;
    }

    if (message?.type !== "save" && message?.type !== "scan") {
      return;
    }

    try {
      const settings = normalizeDryConfig((message.payload ?? {}) as Partial<DryConfig>);
      const isScan = message.type === "scan";
      await (isScan ? onScan(settings) : onSave(settings));
      void panel?.webview.postMessage({ type: isScan ? "scan-done" : "saved", payload: settings });
    } catch (error) {
      void panel?.webview.postMessage({ type: "error", payload: toErrorMessage(error) });
    }
  };

  const command = vscode.commands.registerCommand("dry.openSettingsUI", async () => {
    if (panel) {
      panel.reveal(vscode.ViewColumn.One);
      return;
    }

    panel = vscode.window.createWebviewPanel("drySettings", "DRY settings", vscode.ViewColumn.One, {
      enableScripts: true,
      localResourceRoots: [],
    });
    panel.webview.onDidReceiveMessage(handleMessage);
    panel.onDidDispose(() => {
      panel = undefined;
    });
    panel.webview.html = renderSettingsWebview(getSettings());
  });

  const configListener = vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration("dry")) {
      pushSettings();
    }
  });

  return {
    dispose: () => {
      command.dispose();
      configListener.dispose();
      panel?.dispose();
    },
  };
}
