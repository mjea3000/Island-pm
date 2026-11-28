import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("islandAPI", {
  loadData: () => ipcRenderer.invoke("load-data"),
});
