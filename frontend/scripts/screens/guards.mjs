import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const ALLOWED_PG_HOST = "localhost";
export const ALLOWED_PG_PORT = 54329;
export const ALLOWED_PG_USERNAME = "microlims_test";
export const DB_NAME_PREFIX = "microlims_shots_";
export const DB_NAME_PATTERN = /^microlims_shots_[a-zA-Z0-9_]+$/;

/**
 * Formats a disposable screenshot database name with the required prefix.
 * @param {Date} [date]
 * @returns {string}
 */
export function formatShotsDbName(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    pad(date.getHours()),
    pad(date.getMinutes())
  ].join("");
  return `${DB_NAME_PREFIX}${stamp}`;
}

/**
 * Parses a PostgreSQL ADO-style connection string into normalized fields.
 * Preserves value whitespace so guards can reject malformed values with leading/trailing spaces.
 * @param {string} connectionString
 * @returns {{ host: string, port: number | string | undefined, username: string, database: string }}
 */
export function parseConnectionString(connectionString) {
  if (typeof connectionString !== "string" || !connectionString.trim()) {
    throw new Error("Connection string must be a non-empty string.");
  }

  const fields = new Map();
  for (const part of connectionString.split(";")) {
    if (!part.trim()) continue;
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) {
      throw new Error(`Invalid connection string segment: "${part.trim()}".`);
    }
    const key = part.slice(0, eqIndex).trim().toLowerCase();
    const value = part.slice(eqIndex + 1);
    fields.set(key, value);
  }

  const rawPort = fields.get("port");
  return {
    host: fields.get("host") ?? fields.get("server") ?? "",
    port: rawPort === undefined ? undefined : rawPort,
    username: fields.get("username") ?? fields.get("user id") ?? fields.get("uid") ?? "",
    database: fields.get("database") ?? fields.get("initial catalog") ?? ""
  };
}

function hasEdgeWhitespace(value) {
  return value !== value.trim();
}

/**
 * Hard guard ensuring only disposable microlims_shots_* databases on
 * localhost:54329 with role microlims_test are ever created, migrated, or dropped.
 * Rejects leading/trailing whitespace instead of silently trimming.
 * Accepts either a connection string or an options object.
 * @param {string | { host?: string, port?: number | string, username?: string, database?: string }} target
 * @returns {{ host: string, port: number, username: string, database: string }}
 */
export function assertDisposableDatabaseTarget(target) {
  const parsed = typeof target === "string" ? parseConnectionString(target) : (target ?? {});
  const host = typeof parsed.host === "string" ? parsed.host : "";
  const rawPort = parsed.port;
  const port = typeof rawPort === "string"
    ? (hasEdgeWhitespace(rawPort) || !rawPort.trim() ? NaN : Number(rawPort))
    : Number(rawPort);
  const username = typeof parsed.username === "string" ? parsed.username : "";
  const database = typeof parsed.database === "string" ? parsed.database : "";

  if (hasEdgeWhitespace(host) || host.toLowerCase() !== ALLOWED_PG_HOST) {
    throw new Error(
      `Refusing PostgreSQL host "${host || "<empty>"}": only "${ALLOWED_PG_HOST}" is permitted.`
    );
  }

  if (!Number.isInteger(port) || port !== ALLOWED_PG_PORT) {
    throw new Error(
      `Refusing PostgreSQL port "${rawPort ?? "<empty>"}": only port ${ALLOWED_PG_PORT} is permitted.`
    );
  }

  if (hasEdgeWhitespace(username) || username !== ALLOWED_PG_USERNAME) {
    throw new Error(
      `Refusing PostgreSQL username "${username || "<empty>"}": only "${ALLOWED_PG_USERNAME}" is permitted.`
    );
  }

  if (hasEdgeWhitespace(database) || !DB_NAME_PATTERN.test(database)) {
    throw new Error(
      `Refusing database name "${database || "<empty>"}": name must match ${DB_NAME_PREFIX}<alphanumeric_or_underscore> and never target LIMSV2 or postgres.`
    );
  }

  return { host: ALLOWED_PG_HOST, port: ALLOWED_PG_PORT, username: ALLOWED_PG_USERNAME, database };
}

/**
 * Builds and validates an Npgsql connection string for the disposable shots database.
 * @param {{ host?: string, port?: number | string, username?: string, database: string }} target
 * @returns {string}
 */
export function buildDisposableConnectionString(target) {
  const safe = assertDisposableDatabaseTarget(target);
  return `Host=${safe.host};Port=${safe.port};Database=${safe.database};Username=${safe.username}`;
}

/**
 * Finds the nearest directory containing a `.git` entry, starting from startDir.
 * @param {string} startDir
 * @returns {string}
 */
export function resolveWorktreeRoot(startDir) {
  let current = path.resolve(startDir);
  while (true) {
    if (fs.existsSync(path.join(current, ".git"))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return path.resolve(startDir);
    }
    current = parent;
  }
}

/**
 * If `repoRoot` is a linked git worktree whose `.git` is a file containing `gitdir:`,
 * resolves the main checkout root alongside `repoRoot`.
 * @param {string} repoRoot
 * @returns {string[]}
 */
export function resolveGitForbiddenRoots(repoRoot) {
  const resolvedRoot = path.resolve(repoRoot);
  const roots = [resolvedRoot];
  const dotGitPath = path.join(resolvedRoot, ".git");

  try {
    if (fs.existsSync(dotGitPath) && fs.statSync(dotGitPath).isFile()) {
      const content = fs.readFileSync(dotGitPath, "utf8");
      const match = content.match(/^gitdir:\s*(.+)$/mi);
      if (match) {
        const gitDir = path.resolve(resolvedRoot, match[1].trim());
        const commondirPath = path.join(gitDir, "commondir");
        let mainGitDir = null;
        if (fs.existsSync(commondirPath)) {
          const commonRel = fs.readFileSync(commondirPath, "utf8").trim();
          mainGitDir = path.resolve(gitDir, commonRel);
        } else {
          const normalized = gitDir.replace(/\\/g, "/");
          const wtMatch = normalized.match(/^(.+\/\.git)\/worktrees\/[^/]+$/);
          if (wtMatch) {
            mainGitDir = path.resolve(wtMatch[1]);
          }
        }
        if (mainGitDir && path.basename(mainGitDir).toLowerCase() === ".git") {
          roots.push(path.dirname(mainGitDir));
        }
      }
    }
  } catch {
    // Ignore unreadable .git file; ancestor .git check still applies.
  }

  return roots;
}

/**
 * Resolves symlinks/junctions by walking up to the deepest existing ancestor
 * even when intermediate parent segments do not exist yet.
 * @param {string} targetPath
 * @returns {string}
 */
export function realpathOrResolved(targetPath) {
  const resolved = path.resolve(targetPath);
  if (fs.existsSync(resolved)) {
    try {
      return fs.realpathSync.native ? fs.realpathSync.native(resolved) : fs.realpathSync(resolved);
    } catch {
      return resolved;
    }
  }
  const parent = path.dirname(resolved);
  if (parent !== resolved) {
    return path.join(realpathOrResolved(parent), path.basename(resolved));
  }
  return resolved;
}

function normalizeForCompare(p) {
  const resolved = realpathOrResolved(p);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function hasGitAncestor(targetPath) {
  let current = realpathOrResolved(targetPath);
  while (true) {
    if (fs.existsSync(path.join(current, ".git"))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

/**
 * Hard guard refusing any output directory inside (or equal to) the git worktree,
 * its linked main checkout root, any directory with a `.git` ancestor, or a filesystem root.
 * @param {string} outDir
 * @param {string} repoRoot
 * @returns {string} resolved absolute output directory
 */
export function assertOutDirOutsideRepo(outDir, repoRoot) {
  if (typeof outDir !== "string" || !outDir.trim()) {
    throw new Error("Output directory (--out) must be a non-empty path.");
  }
  if (typeof repoRoot !== "string" || !repoRoot.trim()) {
    throw new Error("Repository root path is required to validate --out.");
  }

  const resolvedOut = path.resolve(outDir);
  const parsedRoot = path.parse(resolvedOut);
  if (resolvedOut === parsedRoot.root) {
    throw new Error(`Refusing filesystem root "${resolvedOut}" as output directory.`);
  }

  const normOut = normalizeForCompare(resolvedOut);
  for (const forbiddenRoot of resolveGitForbiddenRoots(repoRoot)) {
    const normForbidden = normalizeForCompare(forbiddenRoot);
    const rel = path.relative(normForbidden, normOut);
    if (rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel))) {
      throw new Error(
        `Refusing output directory "${resolvedOut}" inside git worktree/repo "${path.resolve(forbiddenRoot)}". Use a folder outside the repository (e.g. %TEMP%/microlims-shots/...).`
      );
    }
  }

  const gitAncestor = hasGitAncestor(resolvedOut);
  if (gitAncestor) {
    throw new Error(
      `Refusing output directory "${resolvedOut}" under git-tracked ancestor "${gitAncestor}".`
    );
  }

  return resolvedOut;
}

/**
 * Default screenshot output directory outside the repository.
 * @param {string} runId
 * @param {string} [tempDir]
 * @returns {string}
 */
export function defaultOutDir(runId, tempDir = os.tmpdir()) {
  const safeRunId = String(runId || "run").replace(/[^a-zA-Z0-9._-]/g, "-");
  return path.join(tempDir, "microlims-shots", safeRunId);
}
