import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  clipboard,
  globalShortcut,
  ipcMain,
  nativeImage,
  Notification,
  shell,
} from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const smokeMode = process.argv.includes("--smoke");
const smokePasteMode = process.argv.includes("--smoke-paste");
const smokeHeuristicsOnly = process.argv.includes("--heuristics-only");
const smokeOutputIndex = process.argv.indexOf("--smoke-output");
const smokeOutputPath =
  smokeOutputIndex >= 0 && process.argv[smokeOutputIndex + 1]
    ? process.argv[smokeOutputIndex + 1]
    : null;

const DEFAULT_CONFIG = {
  enabled: true,
  heuristicsOnly: false,
  redactShortcut: "CommandOrControl+Alt+R",
  redactPasteShortcut: "CommandOrControl+Alt+V",
  toggleShortcut: "CommandOrControl+Alt+Shift+R",
  launchAtLogin: false,
};

let tray = null;
let settingsWindow = null;
let engineWindow = null;
let config = { ...DEFAULT_CONFIG };
let engineStatus = "Starting";
let engineReadyPromise = null;
let resolveEngineReady = null;
let rejectEngineReady = null;
let engineReadySettled = false;
let nextRedactionId = 1;
const pendingRedactions = new Map();
const smokeSampleText =
  "My name is Alex Rivera and my SSN is 472-81-0094. Email me at alex@example.com.";

function configPath() {
  return path.join(app.getPath("userData"), "settings.json");
}

function readConfig() {
  try {
    const raw = fs.readFileSync(configPath(), "utf8");
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function writeConfig() {
  fs.mkdirSync(app.getPath("userData"), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
}

function setStatus(nextStatus) {
  engineStatus = nextStatus;
  updateTrayMenu();
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send("status:changed", getState());
  }
}

function getState() {
  return {
    config,
    engineStatus,
    ready: engineStatus === "Ready",
    platform: process.platform,
    userDataPath: app.getPath("userData"),
  };
}

async function restartGuard() {
  createEngineWindow();
  await engineReadyPromise;
  return getState();
}

function resetEngineReady() {
  engineReadySettled = false;
  engineReadyPromise = new Promise((resolve, reject) => {
    resolveEngineReady = resolve;
    rejectEngineReady = reject;
  });
}

function createEngineWindow() {
  if (engineWindow && !engineWindow.isDestroyed()) {
    engineWindow.destroy();
  }

  resetEngineReady();
  setStatus(config.heuristicsOnly ? "Loading heuristics" : "Loading model");

  engineWindow = new BrowserWindow({
    show: false,
    width: 320,
    height: 240,
    webPreferences: {
      preload: path.join(__dirname, "engine-preload.mjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      webSecurity: false,
    },
  });

  engineWindow.webContents.on("did-finish-load", () => {
    if (engineWindow && !engineWindow.isDestroyed()) {
      engineWindow.webContents.send("engine:init", {
        heuristicsOnly: config.heuristicsOnly,
      });
    }
  });

  engineWindow.webContents.on("did-fail-load", (_event, _code, description) => {
    failEngine(description);
  });

  engineWindow.on("closed", () => {
    engineWindow = null;
    if (!engineReadySettled) {
      failEngine("Engine window closed.");
    }
  });

  engineWindow.loadFile(path.join(__dirname, "engine.html"));
}

function engineReady() {
  engineReadySettled = true;
  setStatus("Ready");
  if (resolveEngineReady) {
    resolveEngineReady();
  }
}

function failEngine(message) {
  engineReadySettled = true;
  setStatus(`Error: ${message}`);
  if (rejectEngineReady) {
    rejectEngineReady(new Error(message));
  }
}

async function protectInEngine(text) {
  await engineReadyPromise;

  if (!engineWindow || engineWindow.isDestroyed()) {
    throw new Error("Rampart engine is not running.");
  }

  const id = nextRedactionId++;
  const response = new Promise((resolve, reject) => {
    pendingRedactions.set(id, { resolve, reject });
    setTimeout(() => {
      if (pendingRedactions.has(id)) {
        pendingRedactions.delete(id);
        reject(new Error("Rampart timed out."));
      }
    }, 30000);
  });

  engineWindow.webContents.send("engine:protect", { id, text });
  return response;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runCommand(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true }, (error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

async function pasteIntoFocusedApp() {
  await sleep(80);

  if (process.platform === "win32") {
    await runCommand("powershell.exe", [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      [
        "$signature = '[DllImport(\"user32.dll\")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);'",
        "Add-Type -MemberDefinition $signature -Name Keyboard -Namespace Win32",
        "Start-Sleep -Milliseconds 60",
        "[Win32.Keyboard]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero)",
        "[Win32.Keyboard]::keybd_event(0x56, 0, 0, [UIntPtr]::Zero)",
        "[Win32.Keyboard]::keybd_event(0x56, 0, 2, [UIntPtr]::Zero)",
        "[Win32.Keyboard]::keybd_event(0x11, 0, 2, [UIntPtr]::Zero)",
      ].join("; "),
    ]);
    return;
  }

  if (process.platform === "darwin") {
    await runCommand("osascript", [
      "-e",
      'tell application "System Events" to keystroke "v" using command down',
    ]);
    return;
  }

  throw new Error("Auto-paste is not configured for this platform.");
}

async function redactClipboard(options = {}) {
  const pasteAfter = Boolean(options.pasteAfter);

  if (!config.enabled) {
    notify("Rampart Desktop", "Disabled");
    return { ok: false, error: "Disabled" };
  }

  const text = clipboard.readText();
  if (!text || !text.trim()) {
    notify("Rampart Desktop", "Clipboard does not contain text.");
    return { ok: false, error: "Clipboard does not contain text." };
  }

  try {
    setStatus("Redacting");
    const redacted = await protectInEngine(text);
    clipboard.writeText(redacted);
    if (pasteAfter) {
      await pasteIntoFocusedApp();
    }
    setStatus("Ready");
    notify("Rampart Desktop", pasteAfter ? "Redacted and pasted." : "Clipboard redacted.");
    return { ok: true, text: redacted };
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    setStatus(`Error: ${message}`);
    notify("Redaction failed", message);
    return { ok: false, error: message };
  }
}

function redactAndPaste() {
  return redactClipboard({ pasteAfter: true });
}

function toggleEnabled() {
  config.enabled = !config.enabled;
  writeConfig();
  updateTrayMenu();
  notify("Rampart Desktop", config.enabled ? "Enabled" : "Disabled");
  return getState();
}

function notify(title, body) {
  if (smokeMode || smokePasteMode) {
    return;
  }

  if (Notification.isSupported()) {
    new Notification({ title, body }).show();
  }
}

function createTrayIcon() {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
      <rect width="64" height="64" rx="14" fill="#111827"/>
      <path d="M32 9 50 16v13c0 12.7-7.5 21.7-18 26-10.5-4.3-18-13.3-18-26V16l18-7Z" fill="#f8fafc"/>
      <path d="M24 21h16v6H24v-6Zm-2 11h20v6H22v-6Z" fill="#111827"/>
    </svg>`;
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const image = nativeImage.createFromDataURL(dataUrl);
  image.setTemplateImage(process.platform === "darwin");
  return image;
}

function createTray() {
  tray = new Tray(createTrayIcon());
  tray.setToolTip("Rampart Desktop");
  tray.on("click", () => {
    if (process.platform === "darwin") {
      updateTrayMenu();
      tray.popUpContextMenu();
    } else {
      showSettingsWindow();
    }
  });
  tray.on("double-click", redactClipboard);
  updateTrayMenu();
}

function updateTrayMenu() {
  if (!tray) {
    return;
  }

  const menu = Menu.buildFromTemplate([
    {
      label: `Rampart: ${engineStatus}`,
      enabled: false,
    },
    {
      label: config.enabled ? "Enabled" : "Disabled",
      type: "checkbox",
      checked: config.enabled,
      click: toggleEnabled,
    },
    {
      label: `Redact Clipboard (${config.redactShortcut})`,
      enabled: config.enabled,
      click: redactClipboard,
    },
    {
      label: `Redact and Paste (${config.redactPasteShortcut})`,
      enabled: config.enabled,
      click: redactAndPaste,
    },
    {
      label: "Settings",
      click: showSettingsWindow,
    },
    {
      label: "Restart Engine",
      click: restartGuard,
    },
    { type: "separator" },
    {
      label: "Quit",
      role: "quit",
    },
  ]);

  tray.setContextMenu(menu);
}

function registerShortcuts() {
  globalShortcut.unregisterAll();

  const redactOk = globalShortcut.register(config.redactShortcut, redactClipboard);
  const redactPasteOk = globalShortcut.register(config.redactPasteShortcut, redactAndPaste);
  const toggleOk = globalShortcut.register(config.toggleShortcut, toggleEnabled);

  if (!redactOk || !redactPasteOk || !toggleOk) {
    notify(
      "Hotkey unavailable",
      "One configured global hotkey is already in use. Open Settings to choose another.",
    );
  }

  return { redactOk, redactPasteOk, toggleOk };
}

function showSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }

  settingsWindow = new BrowserWindow({
    width: 540,
    height: 680,
    resizable: false,
    title: "Rampart Desktop",
    backgroundColor: "#f7f5ef",
    webPreferences: {
      preload: path.join(__dirname, "preload.mjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  settingsWindow.setMenu(null);
  settingsWindow.loadFile(path.join(__dirname, "renderer.html"));
  settingsWindow.on("closed", () => {
    settingsWindow = null;
  });
}

async function saveSettings(nextConfig) {
  const previousHeuristicsOnly = config.heuristicsOnly;
  const previousLaunchAtLogin = config.launchAtLogin;
  config = {
    ...DEFAULT_CONFIG,
    ...config,
    ...nextConfig,
  };

  writeConfig();
  registerShortcuts();
  updateTrayMenu();

  if (previousLaunchAtLogin !== config.launchAtLogin) {
    app.setLoginItemSettings({
      openAtLogin: Boolean(config.launchAtLogin),
      openAsHidden: true,
    });
  }

  if (previousHeuristicsOnly !== config.heuristicsOnly) {
    await restartGuard();
  }

  return getState();
}

function setupIpc() {
  ipcMain.handle("state:get", () => getState());
  ipcMain.handle("settings:save", (_event, nextConfig) => saveSettings(nextConfig));
  ipcMain.handle("clipboard:redact", () => redactClipboard());
  ipcMain.handle("clipboard:redactPaste", () => redactAndPaste());
  ipcMain.handle("enabled:toggle", () => toggleEnabled());
  ipcMain.handle("engine:restart", () => restartGuard().then(() => getState()));
  ipcMain.handle("path:openUserData", () => shell.openPath(app.getPath("userData")));

  ipcMain.on("engine:status", (_event, message) => {
    setStatus(message);
  });

  ipcMain.on("engine:ready", () => {
    engineReady();
  });

  ipcMain.on("engine:error", (_event, message) => {
    failEngine(message);
  });

  ipcMain.on("engine:protect:ok", (_event, response) => {
    const pending = pendingRedactions.get(response.id);
    if (!pending) {
      return;
    }
    pendingRedactions.delete(response.id);
    pending.resolve(response.text);
  });

  ipcMain.on("engine:protect:error", (_event, response) => {
    const pending = pendingRedactions.get(response.id);
    if (!pending) {
      return;
    }
    pendingRedactions.delete(response.id);
    pending.reject(new Error(response.error));
  });
}

function writeSmokeOutput(text) {
  if (smokeOutputPath) {
    fs.writeFileSync(smokeOutputPath, text, "utf8");
  } else {
    console.log(text);
  }
}

async function runSmoke() {
  config = {
    ...config,
    enabled: true,
    heuristicsOnly: smokeHeuristicsOnly,
  };
  createEngineWindow();

  if (smokePasteMode) {
    clipboard.writeText(smokeSampleText);
    const targetWindow = new BrowserWindow({
      show: true,
      width: 420,
      height: 220,
      title: "Rampart Paste Smoke",
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    await targetWindow.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(
          '<!doctype html><html><body><textarea autofocus style="width:380px;height:160px"></textarea><script>document.querySelector("textarea").focus();</script></body></html>',
        ),
    );
    targetWindow.focus();
    targetWindow.webContents.focus();
    await targetWindow.webContents.executeJavaScript('document.querySelector("textarea").focus()');
    await sleep(250);
    await redactClipboard({ pasteAfter: true });
    await sleep(700);
    const pasted = await targetWindow.webContents.executeJavaScript(
      'document.querySelector("textarea").value',
    );
    writeSmokeOutput(pasted);
    app.quit();
    return;
  }

  const redacted = await protectInEngine(smokeSampleText);
  writeSmokeOutput(redacted);
  app.quit();
}

app.whenReady().then(() => {
  config = readConfig();
  setupIpc();

  if (smokeMode || smokePasteMode) {
    runSmoke()
      .catch((error) => {
        console.error(error && error.stack ? error.stack : String(error));
        app.exit(1);
      });
    return;
  }

  createTray();
  registerShortcuts();
  createEngineWindow();
  showSettingsWindow();

  app.on("activate", () => {
    showSettingsWindow();
  });
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
});

app.on("window-all-closed", (event) => {
  event.preventDefault();
});
