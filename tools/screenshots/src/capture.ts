import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { localAddress, type Config } from "./config.ts";
import type { Credentials, DemoContext } from "./demo-data.ts";
import { resolveRoute, type Shot, type Target } from "./shots.ts";

export interface CapturePage {
  goto(url: string): Promise<void>;
  click(role: string, name: string): Promise<void>;
  fill(label: string, value: string): Promise<void>;
  press(key: string): Promise<void>;
  waitFor(target: Target): Promise<void>;
  screenshot(path: string, fullPage: boolean, mask: string[]): Promise<void>;
  close(): Promise<void>;
}

export async function captureAll(
  cfg: Config, ctx: DemoContext, shots: Shot[], openPage: (credentials?: Credentials) => Promise<CapturePage>
) {
  const base = localAddress(cfg.appBaseUrl);
  await mkdir(cfg.outDir, { recursive: true });
  const taken: string[] = [];
  const failed: { id: string; reason: string }[] = [];
  for (const shot of shots) {
    const filename = join(cfg.outDir, shot.file);
    if (dirname(filename) !== cfg.outDir) throw new Error("Unsafe shot filename: " + shot.file);
    const pending = filename + ".pending.png";
    let page: CapturePage | undefined;
    try {
      await rm(filename, { force: true });
      await rm(pending, { force: true });
      const url = new URL(resolveRoute(shot.route, ctx), base);
      if (url.origin !== base.origin) throw new Error("Shot route leaves the local application");
      page = await openPage(shot.role === "anonymous" ? undefined : ctx.users[shot.role]);
      await page.goto(url.href);
      for (const action of shot.actions ?? []) {
        if ("click" in action) await page.click(action.click.role, action.click.name);
        else if ("fill" in action) await page.fill(action.fill.label, action.fill.value);
        else await page.press(action.press);
      }
      await page.waitFor(shot.waitFor);
      await page.screenshot(pending, shot.fullPage ?? false, shot.mask ?? []);
      await rename(pending, filename);
      taken.push(shot.id);
    } catch (error) {
      await rm(pending, { force: true });
      failed.push({ id: shot.id, reason: error instanceof Error ? error.message : String(error) });
    } finally {
      await page?.close();
    }
  }
  return { taken, failed };
}

export async function writeCaptureReport(
  file: string,
  result: Awaited<ReturnType<typeof captureAll>>,
  exclusions: { id: string; reason: string }[]
) {
  const lines = [
    "# Manual screenshot capture",
    "",
    "Taken: " + result.taken.length,
    "Failed: " + result.failed.length,
    "Not capturable: " + exclusions.length,
    "",
    ...result.taken.map((id) => "- Taken " + id),
    ...result.failed.map(({ id, reason }) => "- Failed " + id + " — " + reason),
    ...exclusions.map(({ id, reason }) => "- Not capturable " + id + " — " + reason)
  ];
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, lines.join("\n") + "\n");
  return result.failed.length ? 1 : 0;
}
