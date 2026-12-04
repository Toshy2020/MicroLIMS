import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface Config {
  apiBaseUrl: string;
  appBaseUrl: string;
  adminPassword: string;
  outDir: string;
}

export function localAddress(value: string): URL {
  let url: URL | undefined;
  try { url = new URL(value); } catch { /* Report the same guard error for invalid URLs. */ }
  if (!url || !["http:", "https:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1"].includes(url.hostname) || url.username || url.password) {
    throw new Error("Screenshots can only be captured against localhost.");
  }
  return url;
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const apiBaseUrl = localAddress(env.SHOTS_API_URL ?? "http://127.0.0.1:5187").origin;
  const appBaseUrl = localAddress(env.SHOTS_APP_URL ?? "http://127.0.0.1:5188").origin;
  const adminPassword = env.Seed__InitialAdminPassword;
  if (!adminPassword?.trim()) throw new Error("Seed__InitialAdminPassword is required.");
  const outDir = resolve(env.SHOTS_OUT_DIR ?? fileURLToPath(new URL("../../../documents/Screenshots/", import.meta.url)));
  return { apiBaseUrl, appBaseUrl, adminPassword, outDir };
}
