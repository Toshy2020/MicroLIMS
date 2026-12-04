import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { captureAll, writeCaptureReport, type CapturePage } from "./capture.ts";
import { readPlanIds, resolveRoute, validateShots, type Shot } from "./shots.ts";
import type { DemoContext } from "./demo-data.ts";

const shot: Shot = {
  id: "SS-051", file: "ss-051-sign-in.png", role: "anonymous", route: "/login",
  waitFor: { role: "button", name: "Sign In" }
};
const side = { username: "demo", password: "fake" };
const context: DemoContext = {
  users: { admin: side, analystA: side, analystB: side, sectionHead: side, reviewer: side, qa: side, qcManager: side, rdManager: side },
  roleIds: { admin: 1, analystA: 4, analystB: 4, sectionHead: 2, reviewer: 3, qa: 6, qcManager: 5, rdManager: 7 },
  sampleIds: { received: 1, inTesting: 2, awaitingReview: 3, approved: 4, oos: 5 },
  itemId: 1, mediaLotId: 2, equipmentId: 3
};

async function fixture(t: TestContext) {
  const outDir = await mkdtemp(join(tmpdir(), "microlims-shots-"));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  return { outDir, apiBaseUrl: "http://127.0.0.1:5187", appBaseUrl: "http://localhost:5188", adminPassword: "fake" };
}

function fakePage(overrides: Partial<CapturePage> = {}): CapturePage {
  return {
    async goto() {}, async click() {}, async fill() {}, async press() {},
    async waitFor() {}, async screenshot(path) { await writeFile(path, "fake image"); },
    async close() {}, ...overrides
  };
}

test("duplicate_shot_id_fails", () => {
  assert.match(validateShots({ shots: [shot, shot], notCapturable: [] }, [shot.id]).join("\n"), /Duplicate shot ID SS-051/);
});

test("plan_id_without_shot_or_reason_fails", async () => {
  assert.match(validateShots({ shots: [shot], notCapturable: [] }, ["SS-051", "SS-052"])[0], /SS-052 has no shot or reason/);
  const root = new URL("../../../documents/Screenshots/", import.meta.url);
  const shots = JSON.parse(await readFile(new URL("shots.json", root), "utf8"));
  const ids = readPlanIds(await readFile(new URL("SCREENSHOT_PLAN.md", root), "utf8"));
  assert.equal(ids.length, 126);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(validateShots(shots, ids), []);
});

test("route_tokens_are_resolved", () => {
  assert.equal(resolveRoute("/samples/{sampleIds.approved}/report", context), "/samples/4/report");
  assert.throws(() => resolveRoute("/samples/{sampleIds.missing}", context), /Unknown route token/);
});

test("missing_shot_is_reported_and_exit_code_nonzero", async (t) => {
  const cfg = await fixture(t);
  await writeFile(join(cfg.outDir, shot.file), "obsolete");
  const result = await captureAll(cfg, context, [shot], async () => fakePage({
    async waitFor() { throw new Error("Sign In never appeared"); }
  }));
  const report = join(cfg.outDir, "report.md");
  assert.deepEqual(result.failed, [{ id: shot.id, reason: "Sign In never appeared" }]);
  assert.equal(await writeCaptureReport(report, result, []), 1);
  await assert.rejects(readFile(join(cfg.outDir, shot.file)), { code: "ENOENT" });
  assert.match(await readFile(report, "utf8"), /Failed SS-051.*Sign In never appeared/);
});

test("mask_is_applied_to_changing_timestamps", async (t) => {
  const cfg = await fixture(t);
  const mask = ["^Today at"];
  const result = await captureAll(cfg, context, [{ ...shot, mask }], async () => fakePage({
    async screenshot(path, _fullPage, selectors) {
      const timestamp = "Today at 08:15";
      const rendered = selectors.some((pattern) => new RegExp(pattern).test(timestamp)) ? "[masked]" : timestamp;
      await writeFile(path, rendered);
    }
  }));
  assert.deepEqual(result, { taken: [shot.id], failed: [] });
  assert.equal(await readFile(join(cfg.outDir, shot.file), "utf8"), "[masked]");
});
