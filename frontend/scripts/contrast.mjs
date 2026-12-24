import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const action = process.argv[2];
if (action !== "check" && action !== "update") {
  console.error("Usage: node scripts/contrast.mjs <check|update>");
  process.exit(1);
}

const vitest = fileURLToPath(new URL("vitest.mjs", import.meta.resolve("vitest/package.json")));
const result = spawnSync(process.execPath, [
  vitest, "run", "scripts/theme.contrast.test.mjs", "--reporter=default", "--maxWorkers=2"
], {
  cwd: new URL("../", import.meta.url),
  env: { ...process.env, CONTRAST_ACTION: action },
  stdio: "inherit"
});

if (result.error) console.error(result.error);
process.exitCode = result.status ?? 1;
