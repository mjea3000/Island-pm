// Loads the editable JSON files in /data.
// In the desktop app the files are read by Electron (see src/main/preload.ts);
// in a browser they are fetched; the single-file web build has them baked in.
import { GameData } from "./types";

const FILES = ["island", "factors", "policies", "scenarios", "events", "headlines", "rules", "cabinet"] as const;

declare global {
  interface Window {
    ISLAND_DATA?: GameData;
    islandAPI?: { loadData: () => Promise<GameData> };
  }
}

export async function loadData(): Promise<GameData> {
  if (window.ISLAND_DATA) return window.ISLAND_DATA;
  if (window.islandAPI) return window.islandAPI.loadData();
  const out: Record<string, unknown> = {};
  for (const f of FILES) {
    const res = await fetch(`../data/${f}.json`);
    if (!res.ok) throw new Error(`Could not load data/${f}.json`);
    out[f] = await res.json();
  }
  return out as unknown as GameData;
}

export { FILES };
