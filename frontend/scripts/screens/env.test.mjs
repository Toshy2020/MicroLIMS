import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertOutDirOutsideWorktrees,
  buildCleanDotnetEnv,
  validateFrontendRoot
} from "./env.mjs";

const tempDirs = [];

function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("env", () => {
  it("strips inherited PORT, ASPNETCORE_URLS, and ConnectionStrings keys case-insensitively before applying overrides", () => {
    const cleaned = buildCleanDotnetEnv(
      {
        ASPNETCORE_URLS: "http://localhost:55001",
        ConnectionStrings__Default: "Host=localhost;Port=54329;Database=microlims_shots_1;Username=microlims_test"
      },
      {
        PATH: "C:\\Windows",
        port: "5000",
        PORT: "8080",
        aspnetcore_urls: "http://0.0.0.0:5000",
        ConnectionStrings__DefaultConnection: "Host=prod;Database=LIMSV2",
        "connectionstrings:default": "Host=prod;Database=LIMSV2",
        CUSTOM_VAR: "keep"
      }
    );

    expect(cleaned).toEqual({
      PATH: "C:\\Windows",
      CUSTOM_VAR: "keep",
      ASPNETCORE_URLS: "http://localhost:55001",
      ConnectionStrings__Default: "Host=localhost;Port=54329;Database=microlims_shots_1;Username=microlims_test"
    });
  });

  it("validates --frontend-root as an absolute path to microlims-frontend and checks outDir against both worktrees", () => {
    const sandbox = makeTempDir("microlims-env-root-");
    const wtA = path.join(sandbox, "wt-a");
    const mainB = path.join(sandbox, "main-b");
    const wtB = path.join(sandbox, "wt-b");
    const wtBGitDir = path.join(mainB, ".git", "worktrees", "wt-b");
    const frontendB = path.join(wtB, "frontend");
    const badPkgDir = path.join(sandbox, "other-pkg");
    const outsideDir = path.join(sandbox, "shots-out");

    fs.mkdirSync(path.join(wtA, ".git"), { recursive: true });
    fs.mkdirSync(wtBGitDir, { recursive: true });
    fs.writeFileSync(path.join(wtBGitDir, "commondir"), "../..\n", "utf8");
    fs.mkdirSync(frontendB, { recursive: true });
    fs.writeFileSync(path.join(wtB, ".git"), `gitdir: ${wtBGitDir}\n`, "utf8");
    fs.writeFileSync(path.join(frontendB, "package.json"), JSON.stringify({ name: "microlims-frontend" }));
    fs.mkdirSync(badPkgDir, { recursive: true });
    fs.writeFileSync(path.join(badPkgDir, "package.json"), JSON.stringify({ name: "wrong-app" }));

    expect(() => validateFrontendRoot("relative/frontend")).toThrow(/absolute path/i);
    expect(() => validateFrontendRoot(badPkgDir)).toThrow(/microlims-frontend/);

    const validated = validateFrontendRoot(frontendB);
    expect(validated).toEqual({
      frontendRoot: frontendB,
      frontendRepoRoot: wtB
    });

    expect(() => assertOutDirOutsideWorktrees(path.join(wtA, "shots"), [wtA, wtB])).toThrow(/inside git worktree/i);
    expect(() => assertOutDirOutsideWorktrees(path.join(wtB, "shots"), [wtA, wtB])).toThrow(/inside git worktree|git-tracked ancestor/i);
    expect(() => assertOutDirOutsideWorktrees(path.join(mainB, "shots"), [wtA, wtB])).toThrow(/inside git worktree|git-tracked ancestor/i);
    const plainRoot = path.join(sandbox, "plain-root");
    fs.mkdirSync(plainRoot, { recursive: true });
    expect(() => assertOutDirOutsideWorktrees(path.join(plainRoot, "shots"), [wtA, plainRoot])).toThrow(/inside git worktree/i);
    expect(assertOutDirOutsideWorktrees(outsideDir, [wtA, wtB])).toBe(outsideDir);
  });
});
