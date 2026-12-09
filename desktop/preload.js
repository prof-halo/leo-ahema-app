const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("leoDesktop", { focus: () => ipcRenderer.send("focus-window") });
