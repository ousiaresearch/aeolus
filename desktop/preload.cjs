"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("aeolusDesktop", Object.freeze({
  platform: process.platform,
  getConfig: () => ipcRenderer.invoke("aeolus:get-config"),
  connect: (payload) => ipcRenderer.invoke("aeolus:connect", payload),
  startLocal: () => ipcRenderer.invoke("aeolus:start-local"),
  openConnect: () => ipcRenderer.invoke("aeolus:open-connect"),
  minimize: () => ipcRenderer.invoke("aeolus:win-minimize"),
  maximize: () => ipcRenderer.invoke("aeolus:win-maximize"),
  close: () => ipcRenderer.invoke("aeolus:win-close"),
}));
