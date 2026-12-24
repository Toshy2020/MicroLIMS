import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCapture } from "./capture.mjs";
import { startEnv, teardownEnv } from "./env.mjs";
import { assertOutDirOutsideRepo, defaultOutDir, resolveWorktreeRoot } from "./guards.mjs";
import { parseMatrixArgs } from "./matrix.mjs";
import { seedEnvironment } from "./seed.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(HERE, "..", "..");
const REPO_ROOT = resolveWorktreeRoot(FRONTEND_DIR);

async function main() {
  const args = parseMatrixArgs(process.argv.slice(2));
  const runId = `smoke-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  const outDir = assertOutDirOutsideRepo(args.out || defaultOutDir(runId), REPO_ROOT);

  let started = false;
  let teardownPromise = null;

  const runTeardownOnce = async () => {
    if (!started) return null;
    if (!teardownPromise) {
      teardownPromise = teardownEnv({ outDir }).finally(() => {
        started = false;
      });
    }
    return teardownPromise;
  };

  let signalHandled = false;
  const onSignal = (signal) => {
    if (signalHandled) return;
    signalHandled = true;
    void runTeardownOnce()
      .catch((cleanupErr) => {
        console.error(
          "Teardown failed during signal cleanup:",
          cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr)
        );
      })
      .finally(() => {
        process.exit(signal === "SIGINT" ? 130 : 143);
      });
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  try {
    const envState = await startEnv({ outDir, runId });
    started = true;
    const seedSummary = await seedEnvironment({ outDir });
    const captureSummary = await runCapture({
      preset: "smoke",
      outDir,
      browser: args.browser,
      url: envState.viteUrl,
      apiUrl: envState.apiUrl
    });

    const teardownResult = await runTeardownOnce();

    console.log(
      JSON.stringify(
        {
          outDir: captureSummary.outDir,
          dbName: envState.dbName,
          dbDropped: Boolean(teardownResult?.dbDropped),
          shotCount: captureSummary.shotCount,
          durationMs: captureSummary.durationMs,
          consoleErrorCount: captureSummary.consoleErrorCount,
          failedRequestCount: captureSummary.failedRequestCount,
          axeTotalViolations: captureSummary.axeTotalViolations,
          axeTop10: captureSummary.axeTop10,
          notSeeded: seedSummary.notSeeded
        },
        null,
        2
      )
    );
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    if (started) {
      try {
        await runTeardownOnce();
      } catch (cleanupErr) {
        console.error(
          "Teardown failed during error cleanup:",
          cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr)
        );
      }
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
