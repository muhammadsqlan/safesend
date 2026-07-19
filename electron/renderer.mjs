const enabled = document.querySelector("#enabled");
const heuristicsOnly = document.querySelector("#heuristicsOnly");
const launchAtLogin = document.querySelector("#launchAtLogin");
const redactShortcut = document.querySelector("#redactShortcut");
const redactPasteShortcut = document.querySelector("#redactPasteShortcut");
const toggleShortcut = document.querySelector("#toggleShortcut");
const statusPill = document.querySelector("#statusPill");
const saveState = document.querySelector("#saveState");
const platformLabel = document.querySelector("#platformLabel");
const redactNow = document.querySelector("#redactNow");
const redactPasteNow = document.querySelector("#redactPasteNow");
const restartEngine = document.querySelector("#restartEngine");
const openData = document.querySelector("#openData");

let lastState = null;
let saveTimer = null;

function render(state) {
  lastState = state;
  enabled.checked = Boolean(state.config.enabled);
  heuristicsOnly.checked = Boolean(state.config.heuristicsOnly);
  launchAtLogin.checked = Boolean(state.config.launchAtLogin);
  redactShortcut.value = state.config.redactShortcut || "";
  redactPasteShortcut.value = state.config.redactPasteShortcut || "";
  toggleShortcut.value = state.config.toggleShortcut || "";
  statusPill.textContent = state.engineStatus;
  statusPill.dataset.ready = state.ready ? "true" : "false";
  platformLabel.textContent = platformName(state.platform);
  redactNow.disabled = !state.config.enabled;
  redactPasteNow.disabled = !state.config.enabled;
}

function platformName(platform) {
  if (platform === "darwin") return "macOS";
  if (platform === "win32") return "Windows";
  if (platform === "linux") return "Linux";
  return platform;
}

function collect() {
  return {
    enabled: enabled.checked,
    heuristicsOnly: heuristicsOnly.checked,
    launchAtLogin: launchAtLogin.checked,
    redactShortcut: redactShortcut.value.trim(),
    redactPasteShortcut: redactPasteShortcut.value.trim(),
    toggleShortcut: toggleShortcut.value.trim(),
  };
}

function queueSave() {
  saveState.textContent = "Saving";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 350);
}

async function saveNow() {
  try {
    const state = await window.rampart.saveSettings(collect());
    render(state);
    saveState.textContent = "Saved";
  } catch (error) {
    saveState.textContent = "Save failed";
    console.error(error);
  }
}

for (const input of [
  enabled,
  heuristicsOnly,
  launchAtLogin,
  redactShortcut,
  redactPasteShortcut,
  toggleShortcut,
]) {
  input.addEventListener("change", queueSave);
  input.addEventListener("input", queueSave);
}

redactNow.addEventListener("click", async () => {
  redactNow.disabled = true;
  saveState.textContent = "Redacting";
  await window.rampart.redactClipboard();
  const state = await window.rampart.getState();
  render(state);
  saveState.textContent = "Saved";
});

redactPasteNow.addEventListener("click", async () => {
  redactPasteNow.disabled = true;
  saveState.textContent = "Redacting";
  await window.rampart.redactAndPaste();
  const state = await window.rampart.getState();
  render(state);
  saveState.textContent = "Saved";
});

restartEngine.addEventListener("click", async () => {
  saveState.textContent = "Restarting";
  const state = await window.rampart.restartEngine();
  render(state);
  saveState.textContent = "Saved";
});

openData.addEventListener("click", () => {
  window.rampart.openUserData();
});

window.rampart.onStatusChanged((state) => {
  render(state);
});

window.rampart.getState().then(render);
