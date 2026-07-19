import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("engineBridge", {
  onInit: (callback) => {
    ipcRenderer.on("engine:init", (_event, options) => callback(options));
  },
  onProtect: (callback) => {
    ipcRenderer.on("engine:protect", (_event, request) => callback(request));
  },
  status: (message) => ipcRenderer.send("engine:status", message),
  ready: () => ipcRenderer.send("engine:ready"),
  error: (message) => ipcRenderer.send("engine:error", message),
  protectOk: (id, text) => ipcRenderer.send("engine:protect:ok", { id, text }),
  protectError: (id, error) => ipcRenderer.send("engine:protect:error", { id, error }),
});
