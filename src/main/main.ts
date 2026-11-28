// Electron entry point: opens the game window and reads the JSON data files.
import { app, BrowserWindow, ipcMain } from "electron";
import * as fs from "fs";
import * as path from "path";

const FILES = ["island", "factors", "policies", "scenarios", "events", "headlines", "rules", "cabinet"];

function dataDir(): string {
  // When packaged, data/ sits next to the app in resources/ so it can still be edited.
  const packaged = path.join(process.resourcesPath ?? "", "data");
  if (app.isPackaged && fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, "..", "data");
}

ipcMain.handle("load-data", () => {
  const out: Record<string, unknown> = {};
  for (const f of FILES) {
    const file = path.join(dataDir(), `${f}.json`);
    try {
      out[f] = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (e) {
      throw new Error(`Problem reading ${file}: ${(e as Error).message}`);
    }
  }
  return out;
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    title: "Island PM",
    backgroundColor: "#0f1b24",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, "..", "app", "index.html"));
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
