import crypto from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALLOWED_PG_HOST,
  ALLOWED_PG_PORT,
  ALLOWED_PG_USERNAME,
  assertDisposableDatabaseTarget,
  assertOutDirOutsideRepo,
  buildDisposableConnectionString,
  defaultOutDir,
  formatShotsDbName,
  resolveWorktreeRoot
} from "./guards.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(HERE, "..", "..");
const REPO_ROOT = resolveWorktreeRoot(FRONTEND_DIR);
const LATEST_POINTER_PATH = path.join(os.tmpdir(), "microlims-shots", "latest-env.json");

function parseCliArgs(argv) {
  const result = { command: null, out: null, db: null, apiDll: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--") && !result.command) {
      result.command = arg;
      continue;
    }
    if (!arg.startsWith("--")) continue;
    const eq = arg.indexOf("=");
    const key = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
    const val = eq >= 0 ? arg.slice(eq + 1) : argv[i + 1];
    if (eq < 0 && val !== undefined && !val.startsWith("--")) i++;
    if (key === "out") result.out = val;
    else if (key === "db") result.db = val;
    else if (key === "api-dll" || key === "apiDll") result.apiDll = val;
  }
  return result;
}

export function findPsqlExecutable() {
  if (process.env.PSQL_PATH && fs.existsSync(process.env.PSQL_PATH)) {
    return process.env.PSQL_PATH;
  }

  const pathDirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const exeName = process.platform === "win32" ? "psql.exe" : "psql";
  for (const dir of pathDirs) {
    const candidate = path.join(dir, exeName);
    if (fs.existsSync(candidate)) return candidate;
  }

  if (process.platform === "win32") {
    const pgBase = "C:\\Program Files\\PostgreSQL";
    if (fs.existsSync(pgBase)) {
      const versions = fs.readdirSync(pgBase).sort((a, b) => Number(b) - Number(a));
      for (const ver of versions) {
        const candidate = path.join(pgBase, ver, "bin", "psql.exe");
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }

  throw new Error(
    "Could not locate psql executable. Ensure PostgreSQL bin is in PATH or set PSQL_PATH."
  );
}

function runPsql(psqlPath, database, sql) {
  return execFileSync(
    psqlPath,
    [
      "-h",
      ALLOWED_PG_HOST,
      "-p",
      String(ALLOWED_PG_PORT),
      "-U",
      ALLOWED_PG_USERNAME,
      "-d",
      database,
      "-v",
      "ON_ERROR_STOP=1",
      "-tAc",
      sql
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
  ).trim();
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function generateCompliantPassword(prefix = "ShotsAdm!1") {
  return `${prefix}${crypto.randomBytes(4).toString("hex")}Az!9`;
}

export function buildCleanDotnetEnv(overrides, baseEnv = process.env) {
  const cleaned = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (
      /^port$/i.test(key) ||
      /^aspnetcore_urls$/i.test(key) ||
      /^connectionstrings(__|:)/i.test(key)
    ) {
      continue;
    }
    cleaned[key] = value;
  }
  return { ...cleaned, ...overrides };
}

function killProcessTree(pid) {
  if (!pid || !Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore"
      });
    } catch {
      // Process may already have exited.
    }
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Process may already have exited.
    }
  }
}

async function waitForHttp(url, timeoutMs, processHandle, logPath, label) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "";
  while (Date.now() < deadline) {
    if (processHandle && processHandle.exitCode !== null) {
      const tail = fs.existsSync(logPath)
        ? fs.readFileSync(logPath, "utf8").slice(-2000)
        : "(no log)";
      throw new Error(
        `${label} exited prematurely with code ${processHandle.exitCode}.\nLog tail:\n${tail}`
      );
    }
    try {
      const res = await fetch(url);
      if (res.ok) return;
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  const tail = fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf8").slice(-2000) : "";
  throw new Error(`${label} did not become ready at ${url} within ${timeoutMs}ms (${lastError}).\n${tail}`);
}

export function resolveEnvOutDir(explicitOut) {
  if (explicitOut) {
    return assertOutDirOutsideRepo(explicitOut, REPO_ROOT);
  }
  if (fs.existsSync(LATEST_POINTER_PATH)) {
    const pointer = JSON.parse(fs.readFileSync(LATEST_POINTER_PATH, "utf8"));
    if (pointer?.outDir) {
      return assertOutDirOutsideRepo(pointer.outDir, REPO_ROOT);
    }
  }
  throw new Error("No --out specified and no active latest-env.json pointer found.");
}

export function readEnvState(outDir) {
  const safeOut = assertOutDirOutsideRepo(outDir, REPO_ROOT);
  const statePath = path.join(safeOut, "env-state.json");
  if (!fs.existsSync(statePath)) {
    throw new Error(`Environment state file not found at ${statePath}.`);
  }
  return JSON.parse(fs.readFileSync(statePath, "utf8"));
}

/**
 * Creates a disposable PostgreSQL database on localhost:54329, starts the API
 * and Vite dev server, writes credentials + state outside the repo, and returns state.
 */
export async function startEnv(options = {}) {
  const runId = options.runId || new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = assertOutDirOutsideRepo(
    options.outDir || defaultOutDir(runId),
    REPO_ROOT
  );
  fs.mkdirSync(outDir, { recursive: true });
  const logsDir = path.join(outDir, "logs");
  fs.mkdirSync(logsDir, { recursive: true });

  const psqlPath = findPsqlExecutable();
  let safeTarget = assertDisposableDatabaseTarget({
    host: ALLOWED_PG_HOST,
    port: ALLOWED_PG_PORT,
    username: ALLOWED_PG_USERNAME,
    database: options.dbName || formatShotsDbName(new Date())
  });

  // Avoid collision if multiple runs occur within the same minute.
  const exists = runPsql(
    psqlPath,
    "postgres",
    `SELECT 1 FROM pg_database WHERE datname = '${safeTarget.database}';`
  );
  if (exists === "1" && !options.dbName) {
    safeTarget = assertDisposableDatabaseTarget({
      host: ALLOWED_PG_HOST,
      port: ALLOWED_PG_PORT,
      username: ALLOWED_PG_USERNAME,
      database: `${safeTarget.database}_${crypto.randomBytes(2).toString("hex")}`
    });
  }

  let dbCreated = false;
  let apiProc = null;
  let viteProc = null;
  let apiLogFd = null;
  let viteLogFd = null;
  let cleanedUp = false;

  const cleanupStartup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (apiLogFd !== null) {
      try { fs.closeSync(apiLogFd); } catch { /* ignore */ }
      apiLogFd = null;
    }
    if (viteLogFd !== null) {
      try { fs.closeSync(viteLogFd); } catch { /* ignore */ }
      viteLogFd = null;
    }
    killProcessTree(viteProc?.pid);
    killProcessTree(apiProc?.pid);
    if (dbCreated) {
      try {
        const verified = assertDisposableDatabaseTarget(safeTarget);
        runPsql(psqlPath, "postgres", `DROP DATABASE IF EXISTS "${verified.database}" WITH (FORCE);`);
      } catch {
        // Best-effort cleanup on startup failure or signal.
      }
    }
  };

  let signalHandled = false;
  const onSignal = (signal) => {
    if (signalHandled) return;
    signalHandled = true;
    cleanupStartup();
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  try {
    runPsql(psqlPath, "postgres", `CREATE DATABASE "${safeTarget.database}";`);
    dbCreated = true;

    const connStr = buildDisposableConnectionString(safeTarget);

    const apiPort = await getFreePort();
    const vitePort = await getFreePort();
    const apiUrl = `http://localhost:${apiPort}`;
    const viteUrl = `http://localhost:${vitePort}`;

    const initialAdminPassword = generateCompliantPassword("ShotsAdm!1");
    const jwtKey = crypto.randomBytes(48).toString("base64");
    const mfaKey = crypto.randomBytes(32).toString("base64");

    const apiStorageDir = path.join(outDir, "api-storage");
    fs.mkdirSync(apiStorageDir, { recursive: true });

    const apiLogPath = path.join(logsDir, "api.log");
    const viteLogPath = path.join(logsDir, "vite.log");
    apiLogFd = fs.openSync(apiLogPath, "a");
    viteLogFd = fs.openSync(viteLogPath, "a");

    const apiProjectPath = path.join(REPO_ROOT, "backend", "MicroLIMS.API");
    const apiArgs = options.apiDll
      ? [path.resolve(options.apiDll)]
      : ["run", "--project", apiProjectPath, "--no-launch-profile"];

    apiProc = spawn("dotnet", apiArgs, {
      cwd: REPO_ROOT,
      detached: true,
      stdio: ["ignore", apiLogFd, apiLogFd],
      env: buildCleanDotnetEnv({
        ASPNETCORE_ENVIRONMENT: "Development",
        APPLY_MIGRATIONS: "true",
        ASPNETCORE_URLS: apiUrl,
        ConnectionStrings__Default: connStr,
        Seed__InitialAdminPassword: initialAdminPassword,
        Jwt__Key: jwtKey,
        Mfa__ActiveKeyId: "shots-k1",
        "Mfa__EncryptionKeys__shots-k1": mfaKey,
        Frontend__Origin: `${viteUrl},http://127.0.0.1:${vitePort}`,
        Storage__Provider: "Local",
        Storage__BasePath: apiStorageDir,
        Logging__LogLevel__Default: "Warning"
      })
    });
    apiProc.unref();

    await waitForHttp(`${apiUrl}/health/ready`, 180_000, apiProc, apiLogPath, "MicroLIMS API");

    const viteBin = path.join(FRONTEND_DIR, "node_modules", "vite", "bin", "vite.js");
    viteProc = spawn(
      process.execPath,
      [viteBin, "--host", "127.0.0.1", "--port", String(vitePort), "--strictPort"],
      {
        cwd: FRONTEND_DIR,
        detached: true,
        stdio: ["ignore", viteLogFd, viteLogFd],
        env: {
          ...process.env,
          PORT: String(vitePort),
          VITE_API_BASE_URL: `${apiUrl}/api`
        }
      }
    );
    viteProc.unref();

    await waitForHttp(`${viteUrl}/`, 60_000, viteProc, viteLogPath, "Vite dev server");

    const credentialsPath = path.join(outDir, "credentials.json");
    const credentials = {
      dbName: safeTarget.database,
      apiUrl,
      viteUrl,
      initialAdmin: {
        username: "admin",
        password: initialAdminPassword
      },
      users: {}
    };
    fs.writeFileSync(credentialsPath, JSON.stringify(credentials, null, 2) + "\n", "utf8");

    const state = {
      runId,
      outDir,
      dbName: safeTarget.database,
      pgHost: safeTarget.host,
      pgPort: safeTarget.port,
      pgUsername: safeTarget.username,
      apiUrl,
      viteUrl,
      apiPid: apiProc.pid ?? null,
      vitePid: viteProc.pid ?? null,
      credentialsPath,
      apiLogPath,
      viteLogPath,
      startedAt: new Date().toISOString()
    };

    const statePath = path.join(outDir, "env-state.json");
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n", "utf8");
    fs.mkdirSync(path.dirname(LATEST_POINTER_PATH), { recursive: true });
    fs.writeFileSync(LATEST_POINTER_PATH, JSON.stringify({ outDir, statePath }, null, 2) + "\n", "utf8");

    fs.closeSync(apiLogFd);
    apiLogFd = null;
    fs.closeSync(viteLogFd);
    viteLogFd = null;
    return state;
  } catch (err) {
    cleanupStartup();
    throw err;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
}

/**
 * Stops Vite and API processes and drops the disposable microlims_shots_* database.
 */
export async function teardownEnv(options = {}) {
  const outDir = resolveEnvOutDir(options.outDir);
  const statePath = path.join(outDir, "env-state.json");
  if (!fs.existsSync(statePath)) {
    throw new Error(`No env-state.json found at ${statePath}.`);
  }

  const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  const safeTarget = assertDisposableDatabaseTarget({
    host: state.pgHost,
    port: state.pgPort,
    username: state.pgUsername,
    database: state.dbName
  });

  killProcessTree(state.vitePid);
  killProcessTree(state.apiPid);

  // Brief pause so OS sockets and PG connections close cleanly.
  await new Promise((r) => setTimeout(r, 800));

  const psqlPath = findPsqlExecutable();
  runPsql(
    psqlPath,
    "postgres",
    `DROP DATABASE IF EXISTS "${safeTarget.database}" WITH (FORCE);`
  );
  const remaining = runPsql(
    psqlPath,
    "postgres",
    `SELECT 1 FROM pg_database WHERE datname = '${safeTarget.database}';`
  );
  if (remaining === "1") {
    throw new Error(`Failed to drop disposable database "${safeTarget.database}".`);
  }

  state.tornDownAt = new Date().toISOString();
  state.dbDropped = true;
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n", "utf8");

  if (fs.existsSync(LATEST_POINTER_PATH)) {
    try {
      const ptr = JSON.parse(fs.readFileSync(LATEST_POINTER_PATH, "utf8"));
      if (ptr?.outDir === outDir) {
        fs.unlinkSync(LATEST_POINTER_PATH);
      }
    } catch {
      // ignore
    }
  }

  return state;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const cmd = args.command || "up";
  if (cmd === "teardown" || cmd === "down") {
    const state = await teardownEnv({ outDir: args.out });
    console.log(JSON.stringify({ action: "teardown", dbName: state.dbName, dbDropped: state.dbDropped, outDir: state.outDir }));
    return;
  }
  if (cmd === "up" || cmd === "start") {
    const state = await startEnv({ outDir: args.out, dbName: args.db, apiDll: args.apiDll });
    console.log(JSON.stringify(state, null, 2));
    return;
  }
  throw new Error(`Unknown env command "${cmd}". Use "up" or "teardown".`);
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1])) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
