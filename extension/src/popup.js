import {
  DEFAULT_REDACT_LABELS,
  DEFAULT_SETTINGS,
  REDACTION_GROUPS,
  normalizeSettings,
  optionsFromSettings,
} from "./settings.js";

const form = document.querySelector("#redaction-form");
const input = document.querySelector("#input");
const output = document.querySelector("#output");
const status = document.querySelector("#status");
const tokens = document.querySelector("#tokens");
const heuristicsOnly = document.querySelector("#heuristics-only");
const inlineControlsEnabled = document.querySelector("#inline-controls-enabled");
const replacementStyle = document.querySelector("#replacement-style");
const redactionGroups = document.querySelector("#redaction-groups");
const revealButton = document.querySelector("#reveal");
const copyButton = document.querySelector("#copy");
const resetButton = document.querySelector("#reset");
const buttons = [...document.querySelectorAll("button")];

let sessionOptions = optionsFromSettings(DEFAULT_SETTINGS);

function setStatus(text, kind = "idle") {
  status.textContent = text;
  status.title = text;
  status.classList.toggle("error", kind === "error");
}

function setBusy(isBusy) {
  for (const button of buttons) {
    button.disabled = isBusy;
  }
}

function renderTokens(placeholders = []) {
  tokens.replaceChildren();
  if (placeholders.length === 0) {
    tokens.hidden = true;
    return;
  }

  tokens.hidden = false;
  for (const placeholder of placeholders) {
    const chip = document.createElement("span");
    chip.className = "token";
    chip.textContent = placeholder;
    tokens.append(chip);
  }
}

function selectedRedactLabels() {
  const selected = new Set();
  for (const checkbox of redactionGroups.querySelectorAll("input[type='checkbox']")) {
    if (!checkbox.checked) {
      continue;
    }
    for (const label of checkbox.dataset.labels.split(",")) {
      selected.add(label);
    }
  }
  return [...selected];
}

function renderRedactionGroups(redactLabels) {
  const selected = new Set(redactLabels);
  redactionGroups.replaceChildren();

  for (const group of REDACTION_GROUPS) {
    const label = document.createElement("label");
    label.className = "check-row";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.dataset.labels = group.labels.join(",");
    checkbox.checked = group.labels.every((item) => selected.has(item));

    const text = document.createElement("span");
    text.textContent = group.label;

    label.append(checkbox, text);
    redactionGroups.append(label);
  }
}

function currentOptions() {
  return optionsFromSettings({
    heuristicsOnly: heuristicsOnly.checked,
    inlineControlsEnabled: inlineControlsEnabled.checked,
    replacementStyle: replacementStyle.value,
    redactLabels: selectedRedactLabels(),
  });
}

async function saveSettings() {
  await chrome.storage.sync.set({
    heuristicsOnly: heuristicsOnly.checked,
    inlineControlsEnabled: inlineControlsEnabled.checked,
    replacementStyle: replacementStyle.value,
    redactLabels: selectedRedactLabels(),
  });
}

async function request(type, payload = {}) {
  const response = await chrome.runtime.sendMessage({
    target: "safesend-background",
    type,
    ...payload,
  });

  if (!response?.ok) {
    throw new Error(response?.error ?? "SafeSend request failed.");
  }

  return response;
}

async function protectText() {
  const text = input.value;
  if (!text.trim()) {
    setStatus("Empty", "error");
    output.value = "";
    renderTokens();
    return;
  }

  const options = currentOptions();
  const statusText = options.heuristicsOnly ? "Protecting" : "Loading";
  setStatus(statusText);
  setBusy(true);

  try {
    const response = await request("protect", { text, options });
    output.value = response.result.text;
    renderTokens(response.result.placeholders);
    sessionOptions = options;
    setStatus("Protected");
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    setBusy(false);
  }
}

async function revealText() {
  const text = output.value || input.value;
  if (!text.trim()) {
    setStatus("Empty", "error");
    return;
  }

  setStatus("Revealing");
  setBusy(true);

  try {
    const response = await request("reveal", {
      text,
      options: sessionOptions,
    });
    output.value = response.text;
    setStatus("Revealed");
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    setBusy(false);
  }
}

async function copyOutput() {
  if (!output.value) {
    setStatus("Empty", "error");
    return;
  }

  await navigator.clipboard.writeText(output.value);
  setStatus("Copied");
}

async function resetSession() {
  setStatus("Resetting");
  setBusy(true);

  try {
    await request("reset");
    output.value = "";
    renderTokens();
    sessionOptions = currentOptions();
    setStatus("Reset");
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    setBusy(false);
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  protectText();
});

revealButton.addEventListener("click", revealText);
copyButton.addEventListener("click", copyOutput);
resetButton.addEventListener("click", resetSession);

heuristicsOnly.addEventListener("change", async () => {
  await saveSettings();
});

inlineControlsEnabled.addEventListener("change", async () => {
  await saveSettings();
});

replacementStyle.addEventListener("change", async () => {
  await saveSettings();
});

redactionGroups.addEventListener("change", async (event) => {
  if (event.target instanceof HTMLInputElement) {
    await saveSettings();
  }
});

renderRedactionGroups(DEFAULT_REDACT_LABELS);

const saved = normalizeSettings(await chrome.storage.sync.get(DEFAULT_SETTINGS));
heuristicsOnly.checked = saved.heuristicsOnly;
inlineControlsEnabled.checked = saved.inlineControlsEnabled;
replacementStyle.value = saved.replacementStyle;
renderRedactionGroups(saved.redactLabels);
sessionOptions = currentOptions();
