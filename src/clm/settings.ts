// src/clm/settings.ts
// RF-CLM-039: settings persistence (user preferences for CLM).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";

export interface ClmSettings {
  clmEnabled: boolean;
  strictSteering: boolean;
  annotationBaseDir: string;
}

export const DEFAULT_SETTINGS: ClmSettings = {
  clmEnabled: true,
  strictSteering: false,
  annotationBaseDir: ".agent/polyrepl-clm",
};

function settingsPath(baseDir: string): string {
  return join(baseDir, "settings.json");
}

export function loadSettings(baseDir: string = ".agent/polyrepl-clm"): ClmSettings {
  const path = settingsPath(baseDir);
  if (!existsSync(path)) return { ...DEFAULT_SETTINGS };
  const raw = readFileSync(path, "utf8");
  if (raw.trim() === "") return { ...DEFAULT_SETTINGS };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(
  settings: ClmSettings,
  baseDir: string = ".agent/polyrepl-clm",
): string {
  const path = settingsPath(baseDir);
  mkdirSync(baseDir, { recursive: true });
  writeFileSync(path, JSON.stringify(settings, null, 2), "utf8");
  return path;
}
