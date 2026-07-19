import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("rampart", {
  getState: () => ipcRenderer.invoke("state:get"),
  saveSettings: (settings) => ipcRenderer.invoke("settings:save", settings),
  redactClipboard: () => ipcRenderer.invoke("clipboard:redact"),
  redactAndPaste: () => ipcRenderer.invoke("clipboard:redactPaste"),
  toggleEnabled: () => ipcRenderer.invoke("enabled:toggle"),
  restartEngine: () => ipcRenderer.invoke("engine:restart"),
  openUserData: () => ipcRenderer.invoke("path:openUserData"),
  onStatusChanged: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("status:changed", listener);
    return () => ipcRenderer.removeListener("status:changed", listener);
  },
});
