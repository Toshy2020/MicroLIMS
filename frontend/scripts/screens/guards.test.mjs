import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assertDisposableDatabaseTarget,
  assertOutDirOutsideRepo,
  buildDisposableConnectionString,
  defaultOutDir,
  formatShotsDbName,
  parseConnectionString,
  realpathOrResolved,
  resolveGitForbiddenRoots
} from "./guards.mjs";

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

describe("guards", () => {
  it("formats disposable database names with microlims_shots_ prefix", () => {
    const dt = new Date(2026, 11, 17, 9, 5);
    expect(formatShotsDbName(dt)).toBe("microlims_shots_202612170905");
  });

  it("parses ADO connection strings case-insensitively while preserving value whitespace", () => {
    expect(
      parseConnectionString("Host=localhost; Port=54329; Database=microlims_shots_202612170905; Username=microlims_test")
    ).toEqual({
      host: "localhost",
      port: "54329",
      database: "microlims_shots_202612170905",
      username: "microlims_test"
    });
  });

  it("accepts only localhost:54329, microlims_test, and microlims_shots_* database names", () => {
    expect(
      assertDisposableDatabaseTarget({
        host: "localhost",
        port: 54329,
        username: "microlims_test",
        database: "microlims_shots_202612170905"
      })
    ).toEqual({
      host: "localhost",
      port: 54329,
      username: "microlims_test",
      database: "microlims_shots_202612170905"
    });

    expect(
      buildDisposableConnectionString({
        host: "localhost",
        port: 54329,
        username: "microlims_test",
        database: "microlims_shots_202612170905"
      })
    ).toBe("Host=localhost;Port=54329;Database=microlims_shots_202612170905;Username=microlims_test");
  });

  it("refuses non-localhost hosts, wrong ports, wrong usernames, non-prefixed DB names, and edge whitespace", () => {
    expect(() =>
      assertDisposableDatabaseTarget("Host=prod.example.com;Port=54329;Database=microlims_shots_1;Username=microlims_test")
    ).toThrow(/host/i);

    expect(() =>
      assertDisposableDatabaseTarget("Host=127.0.0.1;Port=54329;Database=microlims_shots_1;Username=microlims_test")
    ).toThrow(/host/i);

    expect(() =>
      assertDisposableDatabaseTarget("Host=localhost;Port=5432;Database=microlims_shots_1;Username=microlims_test")
    ).toThrow(/port/i);

    expect(() =>
      assertDisposableDatabaseTarget("Host=localhost;Port=54329;Database=microlims_shots_1;Username=postgres")
    ).toThrow(/username/i);

    for (const badDb of [
      "LIMSV2",
      "postgres",
      "microlims_test_1",
      "microlims_shots_",
      "microlims_shots_1;DROP",
      " microlims_shots_1",
      "microlims_shots_1 "
    ]) {
      expect(() =>
        assertDisposableDatabaseTarget({
          host: "localhost",
          port: 54329,
          username: "microlims_test",
          database: badDb
        })
      ).toThrow(/database name/i);
    }

    expect(() =>
      assertDisposableDatabaseTarget("Host=localhost;Port=54329;Database= microlims_shots_1;Username=microlims_test")
    ).toThrow(/database name/i);
    expect(() =>
      assertDisposableDatabaseTarget({ host: " localhost", port: 54329, username: "microlims_test", database: "microlims_shots_1" })
    ).toThrow(/host/i);
    expect(() =>
      assertDisposableDatabaseTarget({ host: "localhost", port: " 54329", username: "microlims_test", database: "microlims_shots_1" })
    ).toThrow(/port/i);
    expect(() =>
      assertDisposableDatabaseTarget({ host: "localhost", port: 54329, username: "microlims_test ", database: "microlims_shots_1" })
    ).toThrow(/username/i);
  });

  it("refuses filesystem roots, empty paths, .. traversal, ..shots child, and case-variant worktree paths", () => {
    const repoRoot = path.resolve("I:/MicroLIMS-wt-r4/w5-0-5-screens");
    const fsRoot = path.parse(repoRoot).root;

    expect(() => assertOutDirOutsideRepo("", repoRoot)).toThrow(/non-empty/i);
    expect(() => assertOutDirOutsideRepo(fsRoot, repoRoot)).toThrow(/filesystem root/i);
    expect(() => assertOutDirOutsideRepo(repoRoot, repoRoot)).toThrow(/inside git worktree/i);
    expect(() => assertOutDirOutsideRepo(path.join(repoRoot, "shots"), repoRoot)).toThrow(/inside git worktree/i);
    expect(() => assertOutDirOutsideRepo(path.join(repoRoot, "..shots"), repoRoot)).toThrow(/inside git worktree/i);
    expect(() => assertOutDirOutsideRepo(path.join(repoRoot, "sub", "..", "shots"), repoRoot)).toThrow(/inside git worktree/i);
    expect(() => assertOutDirOutsideRepo(path.join(repoRoot, "..", "w5-0-5-screens", "shots"), repoRoot)).toThrow(/inside git worktree/i);

    if (process.platform === "win32") {
      const lowerVariant = path.join(repoRoot.toLowerCase(), "NestedOut");
      expect(() => assertOutDirOutsideRepo(lowerVariant, repoRoot)).toThrow(/inside git worktree/i);
    }
  });

  it("refuses nested non-existent paths under a junction/symlink into a repo", () => {
    const sandbox = makeTempDir("microlims-junction-");
    const fakeRepo = path.join(sandbox, "repo");
    fs.mkdirSync(path.join(fakeRepo, ".git"), { recursive: true });

    const junctionPath = path.join(sandbox, "link-to-repo");
    fs.symlinkSync(fakeRepo, junctionPath, process.platform === "win32" ? "junction" : "dir");

    const nestedNonExistent = path.join(junctionPath, "missing-a", "missing-b", "out");
    expect(realpathOrResolved(nestedNonExistent)).toBe(
      path.join(fs.realpathSync(fakeRepo), "missing-a", "missing-b", "out")
    );
    expect(() => assertOutDirOutsideRepo(nestedNonExistent, fakeRepo)).toThrow(/inside git worktree/i);
  });

  it("refuses both a linked worktree and its main checkout root parsed from .git gitdir:", () => {
    const sandbox = makeTempDir("microlims-wt-");
    const mainRepo = path.join(sandbox, "main-repo");
    const worktreeRepo = path.join(sandbox, "wt-branch");
    const worktreeGitDir = path.join(mainRepo, ".git", "worktrees", "wt-branch");

    fs.mkdirSync(worktreeGitDir, { recursive: true });
    fs.writeFileSync(path.join(worktreeGitDir, "commondir"), "../..\n", "utf8");
    fs.mkdirSync(worktreeRepo, { recursive: true });
    fs.writeFileSync(path.join(worktreeRepo, ".git"), `gitdir: ${worktreeGitDir}\n`, "utf8");

    expect(resolveGitForbiddenRoots(worktreeRepo)).toEqual([worktreeRepo, mainRepo]);
    expect(() => assertOutDirOutsideRepo(path.join(worktreeRepo, "shots"), worktreeRepo)).toThrow(/inside git worktree/i);
    expect(() => assertOutDirOutsideRepo(path.join(mainRepo, "shots"), worktreeRepo)).toThrow(/inside git worktree/i);

    // Unrelated dir whose ancestor contains .git is also refused even when compared against another repoRoot.
    const unrelatedRepo = path.join(sandbox, "unrelated-repo");
    fs.mkdirSync(path.join(unrelatedRepo, ".git"), { recursive: true });
    expect(() =>
      assertOutDirOutsideRepo(path.join(unrelatedRepo, "a", "b"), worktreeRepo)
    ).toThrow(/git-tracked ancestor/i);
  });

  it("allows output directories outside any git repo including sibling names sharing prefix", () => {
    const sandbox = makeTempDir("microlims-sibling-");
    const repoRoot = path.join(sandbox, "w5-0-5-screens");
    const siblingOut = path.join(sandbox, "w5-0-5-screens-out");
    expect(assertOutDirOutsideRepo(siblingOut, repoRoot)).toBe(siblingOut);

    const tempOut = defaultOutDir("run-20261217", sandbox);
    expect(tempOut).toBe(path.join(sandbox, "microlims-shots", "run-20261217"));
    expect(assertOutDirOutsideRepo(tempOut, repoRoot)).toBe(tempOut);
  });
});
