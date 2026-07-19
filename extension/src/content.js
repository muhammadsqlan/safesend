import { DEFAULT_SETTINGS, normalizeSettings, optionsFromSettings } from "./settings.js";
import { applyPolicy, detectHeuristics } from "../../node_modules/@nationaldesignstudio/rampart/index.ts";

const EDITOR_SELECTOR = "textarea, input, [role='searchbox'], [role='textbox'], [contenteditable]:not([contenteditable='false'])";
const SENSITIVE_FIELD_PATTERN = /(^|[-_:])(email|e-mail|password|passwd|passcode|username|login|credit|card|cc|ssn|social|security|bank|routing|account)($|[-_:])/i;
const SENSITIVE_AUTOCOMPLETE = new Set([
  "cc-csc",
  "cc-exp",
  "cc-exp-month",
  "cc-exp-year",
  "cc-name",
  "cc-number",
  "current-password",
  "email",
  "new-password",
  "one-time-code",
  "tel",
  "username",
]);

const controls = new Map();
const scanStates = new Map();
let settings = normalizeSettings(DEFAULT_SETTINGS);
let host;
let root;
let controlsLayer;
let toast;
let toastTimer;
let mutationObserver;
let resizeObserver;
let refreshFrame;

function createInterface() {
  if (host?.isConnected) {
    return;
  }

  host = document.createElement("div");
  host.dataset.safesendRoot = "";
  host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;";
  root = host.attachShadow({ mode: globalThis.__SAFESEND_TEST__ ? "open" : "closed" });

  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; }
    *, *::before, *::after { box-sizing: border-box; }
    #controls { position: fixed; inset: 0; pointer-events: none; }
    .control {
      align-items: center;
      appearance: none;
      background: rgba(255, 255, 255, 0.96);
      border: 1px solid #19715a;
      border-radius: 50%;
      box-shadow: 0 1px 5px rgba(15, 38, 30, 0.16);
      color: #19715a;
      cursor: pointer;
      display: inline-flex;
      font: 650 13px/1 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      height: 28px;
      justify-content: center;
      letter-spacing: 0;
      margin: 0;
      padding: 0;
      pointer-events: auto;
      position: fixed;
      transition: background-color 120ms ease, border-color 120ms ease, box-shadow 120ms ease, color 120ms ease, transform 120ms ease;
      width: 28px;
    }
    .control:hover { background: #edf8f3; border-color: #0f5d49; box-shadow: 0 2px 8px rgba(15, 38, 30, 0.22); color: #0f5d49; transform: translateY(-1px); }
    .control:focus-visible { outline: 3px solid rgba(25, 113, 90, 0.3); outline-offset: 2px; }
    .control:disabled { cursor: wait; transform: none; }
    .control[data-state="loading"] .mark { display: none; }
    .control[data-state="loading"]::before {
      animation: spin 700ms linear infinite;
      border: 2px solid rgba(25, 113, 90, 0.24);
      border-radius: 50%;
      border-top-color: #19715a;
      content: "";
      height: 13px;
      width: 13px;
    }
    .control[data-sensitive="true"][data-state="idle"] { animation: sensitive-pulse 1200ms ease-in-out infinite; }
    .control[data-state="success"] { background: #e8f5ef; border-width: 2px; color: #0f5d49; font-size: 9px; }
    .control[data-state="error"] { background: #fff5f5; border-color: #b94646; color: #b94646; }
    .control[hidden] { display: none; }
    .toast {
      align-items: center;
      background: #161d1a;
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 7px;
      bottom: 18px;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.24);
      color: #fff;
      display: flex;
      font: 500 13px/1.35 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      gap: 12px;
      left: 50%;
      letter-spacing: 0;
      max-width: min(360px, calc(100vw - 24px));
      min-height: 42px;
      padding: 9px 10px 9px 13px;
      pointer-events: auto;
      position: fixed;
      transform: translateX(-50%);
    }
    .toast[hidden] { display: none; }
    .toast button {
      appearance: none;
      background: transparent;
      border: 0;
      color: #8bd8bb;
      cursor: pointer;
      font: 750 13px/1 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      letter-spacing: 0;
      padding: 5px 4px;
    }
    .toast button:focus-visible { outline: 2px solid #8bd8bb; outline-offset: 1px; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @keyframes sensitive-pulse {
      0%, 100% { border-width: 1px; font-weight: 600; transform: scale(1); }
      50% { border-width: 3px; font-weight: 900; transform: scale(1.06); }
    }
    @media (prefers-reduced-motion: reduce) {
      .control { transition: none; }
      .control[data-state="loading"]::before { animation-duration: 1400ms; }
      .control[data-sensitive="true"][data-state="idle"] { animation: none; border-width: 2px; font-weight: 850; }
    }
  `;

  controlsLayer = document.createElement("div");
  controlsLayer.id = "controls";
  toast = document.createElement("div");
  toast.className = "toast";
  toast.hidden = true;
  toast.setAttribute("role", "status");
  toast.setAttribute("aria-live", "polite");
  root.append(style, controlsLayer, toast);
  document.documentElement.append(host);
}

function isSensitiveField(element) {
  if (element instanceof HTMLInputElement) {
    const type = (element.type || "text").toLowerCase();
    if (!["text", "search"].includes(type)) {
      return true;
    }
    if ((element.inputMode || "").toLowerCase() === "email") {
      return true;
    }
  }

  const autocomplete = (element.getAttribute("autocomplete") || "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (autocomplete.some((token) => SENSITIVE_AUTOCOMPLETE.has(token))) {
    return true;
  }

  const semanticName = [element.id, element.getAttribute("name"), element.getAttribute("aria-label")]
    .filter(Boolean)
    .join("-");
  return SENSITIVE_FIELD_PATTERN.test(semanticName);
}

function isEligibleEditor(element) {
  if (!(element instanceof HTMLElement) || !element.isConnected) {
    return false;
  }
  if (element.closest("[inert]") || element.getAttribute("aria-hidden") === "true") {
    return false;
  }
  if (element.matches(":disabled, [readonly], [aria-disabled='true']")) {
    return false;
  }
  if (!(element instanceof HTMLInputElement) && !(element instanceof HTMLTextAreaElement) && !element.isContentEditable) {
    return false;
  }
  if (element.isContentEditable) {
    const editableAncestor = element.parentElement?.closest("[contenteditable]:not([contenteditable='false'])");
    if (editableAncestor?.isContentEditable) {
      return false;
    }
  }
  return !isSensitiveField(element);
}

function isSearchEditor(element) {
  return (
    element.getAttribute("role") === "searchbox" ||
    (element instanceof HTMLInputElement && element.type === "search") ||
    element.getAttribute("name") === "q"
  );
}

function isSingleLineEditor(element, rect) {
  return (
    element instanceof HTMLInputElement ||
    isSearchEditor(element) ||
    (element instanceof HTMLTextAreaElement && element.rows === 1) ||
    rect.height <= 56
  );
}

function visibleEditorRect(element) {
  const rect = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  if (
    style.display === "none" ||
    style.visibility === "hidden" ||
    (Number(style.opacity) === 0 && !isSearchEditor(element)) ||
    rect.width < 120 ||
    rect.height < 34 ||
    rect.bottom <= 0 ||
    rect.right <= 0 ||
    rect.top >= innerHeight ||
    rect.left >= innerWidth
  ) {
    return null;
  }
  return rect;
}

function positionControl(element, button) {
  const rect = visibleEditorRect(element);
  if (!rect) {
    button.dataset.positioned = "false";
    syncControlVisibility(button);
    return false;
  }

  const size = 28;
  const inset = 8;
  const top = isSingleLineEditor(element, rect)
    ? rect.top + (rect.height - size) / 2
    : rect.bottom - size - inset;
  button.style.left = `${Math.min(innerWidth - size - 4, Math.max(4, rect.right - size - inset))}px`;
  button.style.top = `${Math.min(innerHeight - size - 4, Math.max(4, top))}px`;
  button.dataset.positioned = "true";
  syncControlVisibility(button);
  return true;
}

function isControlPositioned(button) {
  return button.dataset.positioned === "true";
}

function syncControlVisibility(button) {
  const state = button.dataset.state || "idle";
  const shouldReveal = button.dataset.sensitive === "true" || state !== "idle";
  button.hidden = !(isControlPositioned(button) && shouldReveal);
}

function setControlState(button, state) {
  const mark = button.querySelector(".mark");
  button.dataset.state = state;
  button.disabled = state === "loading";
  mark.textContent = state === "success" ? "OK" : state === "error" ? "!" : "S";
  syncControlVisibility(button);
}

function setSensitive(button, hasFindings) {
  button.dataset.sensitive = String(hasFindings);
  const message = hasFindings
    ? "Sensitive details found. Click to redact with SafeSend"
    : "Redact this text with SafeSend";
  button.title = message;
  button.setAttribute("aria-label", message);
  syncControlVisibility(button);
}

function showToast(message, undo) {
  if (!toast) {
    return;
  }
  clearTimeout(toastTimer);
  toast.replaceChildren();

  const text = document.createElement("span");
  text.textContent = message;
  toast.append(text);

  if (undo) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Undo";
    button.addEventListener("click", () => {
      undo();
      toast.hidden = true;
    });
    toast.append(button);
  }

  toast.hidden = false;
  toastTimer = setTimeout(() => {
    if (toast) {
      toast.hidden = true;
    }
  }, undo ? 8000 : 3500);
}

function editorText(element) {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    return element.value;
  }
  return element.innerText || element.textContent || "";
}

function stateForEditor(element) {
  let state = scanStates.get(element);
  if (!state) {
    state = { revision: 0, timer: undefined, lastText: undefined };
    scanStates.set(element, state);
  }
  return state;
}

function quickHasFindings(text) {
  const options = optionsFromSettings(settings);
  return applyPolicy(detectHeuristics(text), new Set(options.keepLabels)).length > 0;
}

async function requestScan(text) {
  const response = await chrome.runtime.sendMessage({
    target: "safesend-background",
    type: "scan",
    text,
    options: optionsFromSettings(settings),
  });
  if (!response?.ok) {
    throw new Error(response?.error || "SafeSend could not check this text.");
  }
  return response;
}

async function scanEditor(element, revision, text) {
  const state = scanStates.get(element);
  const button = controls.get(element);
  if (!state || !button || !element.isConnected) {
    return;
  }

  try {
    const result = await requestScan(text);
    if (state.revision !== revision || editorText(element) !== text) {
      return;
    }
    state.lastText = text;
    setSensitive(button, Boolean(result.hasFindings));
  } catch {
    if (state.revision === revision) {
      state.lastText = text;
      setSensitive(button, false);
    }
  }
}

function scheduleEditorScan(element, delay = 750) {
  const button = controls.get(element);
  if (!button || !isControlPositioned(button)) {
    return;
  }

  const state = stateForEditor(element);
  const text = editorText(element);
  clearTimeout(state.timer);
  state.timer = undefined;
  state.revision += 1;

  if (!text.trim()) {
    state.lastText = text;
    setSensitive(button, false);
    return;
  }
  if (state.lastText === text) {
    return;
  }

  if (quickHasFindings(text)) {
    state.lastText = text;
    setSensitive(button, true);
    return;
  }
  if (settings.heuristicsOnly) {
    state.lastText = text;
    setSensitive(button, false);
    return;
  }

  const revision = state.revision;
  state.timer = setTimeout(() => {
    state.timer = undefined;
    scanEditor(element, revision, text);
  }, delay);
}

function dispatchInput(element, value) {
  try {
    element.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        composed: true,
        data: value,
        inputType: "insertReplacementText",
      }),
    );
  } catch {
    element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  }
}

function replaceEditorText(element, value) {
  element.focus({ preventScroll: true });

  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    if (setter) {
      setter.call(element, value);
    } else {
      element.value = value;
    }
    dispatchInput(element, value);
    return;
  }

  const selection = document.getSelection();
  const range = document.createRange();
  range.selectNodeContents(element);
  selection?.removeAllRanges();
  selection?.addRange(range);

  let inserted = false;
  try {
    inserted = document.execCommand("insertText", false, value);
  } catch {
    inserted = false;
  }

  if (!inserted) {
    element.textContent = value;
    dispatchInput(element, value);
  }
  selection?.removeAllRanges();
}

async function requestProtection(text) {
  const response = await chrome.runtime.sendMessage({
    target: "safesend-background",
    type: "protect",
    text,
    options: optionsFromSettings(settings),
  });
  if (!response?.ok) {
    throw new Error(response?.error || "SafeSend could not redact this text.");
  }
  return response.result;
}

async function redactEditor(element, button) {
  const original = editorText(element);
  if (!original.trim()) {
    showToast("Type or paste some text first.");
    return;
  }

  setControlState(button, "loading");
  try {
    const result = await requestProtection(original);
    const redacted = result.text;
    if (redacted === original) {
      setSensitive(button, false);
      setControlState(button, "idle");
      showToast("No sensitive details found.");
      return;
    }

    replaceEditorText(element, redacted);
    setSensitive(button, false);
    setControlState(button, "success");
    showToast("Sensitive details redacted locally.", () => {
      if (!element.isConnected) {
        return;
      }
      if (editorText(element) !== redacted) {
        showToast("Text changed, so SafeSend left it alone.");
        return;
      }
      replaceEditorText(element, original);
      showToast("Original text restored.");
    });
    setTimeout(() => {
      if (button.isConnected) {
        setControlState(button, "idle");
      }
    }, 1300);
  } catch (error) {
    setControlState(button, "error");
    showToast(error?.message || "SafeSend could not redact this text.");
    setTimeout(() => {
      if (button.isConnected) {
        setControlState(button, "idle");
      }
    }, 1800);
  }
}

function addControl(element) {
  const button = document.createElement("button");
  button.className = "control";
  button.type = "button";

  const mark = document.createElement("span");
  mark.className = "mark";
  mark.textContent = "S";
  button.append(mark);
  setControlState(button, "idle");
  setSensitive(button, false);

  button.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    redactEditor(element, button);
  });

  controls.set(element, button);
  controlsLayer.append(button);
  resizeObserver?.observe(element);
  if (positionControl(element, button)) {
    scheduleEditorScan(element, 900);
  }
}

function removeControl(element) {
  const button = controls.get(element);
  if (!button) {
    return;
  }
  resizeObserver?.unobserve(element);
  const state = scanStates.get(element);
  clearTimeout(state?.timer);
  if (state) {
    state.revision += 1;
  }
  button.remove();
  controls.delete(element);
  scanStates.delete(element);
}

function refreshControls() {
  refreshFrame = undefined;
  if (!settings.inlineControlsEnabled) {
    return;
  }
  createInterface();

  const eligible = new Set([...document.querySelectorAll(EDITOR_SELECTOR)].filter(isEligibleEditor));
  for (const element of controls.keys()) {
    if (!eligible.has(element)) {
      removeControl(element);
    }
  }
  for (const element of eligible) {
    const button = controls.get(element);
    if (button) {
      const wasPositioned = isControlPositioned(button);
      const isPositioned = positionControl(element, button);
      if (!wasPositioned && isPositioned) {
        scheduleEditorScan(element, 500);
      }
    } else {
      addControl(element);
    }
  }
}

function editorFromTarget(target) {
  if (!(target instanceof Element)) {
    return undefined;
  }
  const editor = target.closest(EDITOR_SELECTOR);
  return editor && isEligibleEditor(editor) ? editor : undefined;
}

function handleEditorInput(event) {
  scheduleRefresh();
  const editor = editorFromTarget(event.target);
  if (!editor) {
    return;
  }
  const delay = event instanceof InputEvent && event.inputType === "insertFromPaste" ? 120 : 750;
  if (controls.has(editor)) {
    scheduleEditorScan(editor, delay);
    return;
  }
  requestAnimationFrame(() => {
    if (controls.has(editor)) {
      scheduleEditorScan(editor, delay);
    }
  });
}

function rescanControls() {
  for (const [element, state] of scanStates) {
    clearTimeout(state.timer);
    state.lastText = undefined;
    state.revision += 1;
    scheduleEditorScan(element, 250);
  }
}

function scheduleRefresh() {
  if (!settings.inlineControlsEnabled || refreshFrame !== undefined) {
    return;
  }
  refreshFrame = requestAnimationFrame(refreshControls);
}

function startWatching() {
  createInterface();
  mutationObserver = new MutationObserver(scheduleRefresh);
  mutationObserver.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["aria-disabled", "aria-hidden", "contenteditable", "disabled", "hidden", "readonly", "type"],
  });
  resizeObserver = new ResizeObserver(scheduleRefresh);
  addEventListener("resize", scheduleRefresh, { passive: true });
  addEventListener("scroll", scheduleRefresh, { passive: true, capture: true });
  document.addEventListener("input", handleEditorInput, true);
  scheduleRefresh();
}

function stopWatching() {
  mutationObserver?.disconnect();
  mutationObserver = undefined;
  resizeObserver?.disconnect();
  resizeObserver = undefined;
  removeEventListener("resize", scheduleRefresh);
  removeEventListener("scroll", scheduleRefresh, true);
  document.removeEventListener("input", handleEditorInput, true);
  if (refreshFrame !== undefined) {
    cancelAnimationFrame(refreshFrame);
    refreshFrame = undefined;
  }
  for (const element of [...controls.keys()]) {
    removeControl(element);
  }
  host?.remove();
  host = undefined;
  root = undefined;
  controlsLayer = undefined;
  toast = undefined;
}

async function initialize() {
  const saved = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  settings = normalizeSettings(saved);
  if (settings.inlineControlsEnabled) {
    startWatching();
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "sync") {
      return;
    }
    const next = { ...settings };
    for (const [key, change] of Object.entries(changes)) {
      next[key] = change.newValue;
    }
    const wasEnabled = settings.inlineControlsEnabled;
    settings = normalizeSettings(next);
    if (!wasEnabled && settings.inlineControlsEnabled) {
      startWatching();
    } else if (wasEnabled && !settings.inlineControlsEnabled) {
      stopWatching();
    } else {
      scheduleRefresh();
      rescanControls();
    }
  });
}

initialize().catch(() => {
  // Restricted pages can reject extension APIs while they are unloading.
});
