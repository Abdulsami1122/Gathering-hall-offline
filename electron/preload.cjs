const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("gatheringHallDesktop", {
  print: () => ipcRenderer.invoke("gathering-hall:print"),
});
