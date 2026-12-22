#!/usr/bin/env node
/**
 * Trend Workbench Playwright E2E 本地编排脚本。
 *
 * 流程：
 * 1. 定位本机 PostgreSQL 16 二进制并启动隔离临时实例（独立数据目录与随机端口）
 * 2. 运行全部 Alembic 迁移与幂等种子数据（离线夹具模式）
 * 3. 启动 FastAPI 后端并等待 /api/health 就绪
 * 4. 故意用死端口 API_INTERNAL_URL 构建前端，验证 Next.js 运行时代理不烘焙构建期地址
 * 5. 以真实运行时 API_INTERNAL_URL 启动前端生产服务并等待 /login 就绪
 * 6. 运行 Playwright E2E 套件
 * 7. 无论成功或失败都清理子进程组、停止临时 PostgreSQL 并删除临时目录
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const apiDir = path.join(repoRoot, "apps", "api");

const API_PORT = 8000;
const WEB_PORT = 3002;
const API_ORIGIN = `http://127.0.0.1:${API_PORT}`;
const WEB_ORIGIN = `http://127.0.0.1:${WEB_PORT}`;
const BUILD_TIME_DEAD_API_ORIGIN = "http://127.0.0.1:65530";

const DB_SCHEME = "postgresql+asyncpg";
const JWT_SECRET = "trend-workbench-e2e-jwt-secret-2026";
const DEMO_EMAIL = "topic-radar-demo@example.com";
const DEMO_PASSWORD = "DemoPass123!";

const MAX_LOG_CHARS = 200_000;
const VERBOSE = process.env.E2E_VERBOSE === "1";

function log(message) {
  process.stdout.write(`[run-e2e] ${message}\n`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getErrorCode(error) {
  if (error && typeof error === "object" && "code" in error) {
    return error.code;
  }
  return undefined;
}

function findPg16BinDir() {
  const candidates = [];
  if (process.env.PG16_BIN) {
    candidates.push(process.env.PG16_BIN);
  }
  candidates.push(
    "/opt/homebrew/opt/postgresql@16/bin",
    "/usr/local/opt/postgresql@16/bin",
    "/usr/lib/postgresql/16/bin",
  );

  const hasRequiredBinaries = (dir) =>
    Boolean(dir) &&
    fs.existsSync(path.join(dir, "initdb")) &&
    fs.existsSync(path.join(dir, "pg_ctl")) &&
    fs.existsSync(path.join(dir, "createdb")) &&
    fs.existsSync(path.join(dir, "pg_isready"));

  for (const dir of candidates) {
    if (hasRequiredBinaries(dir)) {
      return dir;
    }
  }

  const cellarRoots = [
    "/opt/homebrew/Cellar/postgresql@16",
    "/usr/local/Cellar/postgresql@16",
  ];
  for (const root of cellarRoots) {
    if (!fs.existsSync(root)) continue;
    try {
      const entries = fs.readdirSync(root, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const binDir = path.join(root, entry.name, "bin");
        if (hasRequiredBinaries(binDir)) {
          return binDir;
        }
      }
    } catch {
      // ignore scan failures and continue
    }
  }

  const whichInitdb = spawnSync("which", ["initdb"], { encoding: "utf8" });
  if (whichInitdb.status === 0) {
    const resolved = whichInitdb.stdout.trim();
    if (resolved && (resolved.includes("postgresql@16") || resolved.includes("/16/"))) {
      const dir = path.dirname(resolved);
      if (hasRequiredBinaries(dir)) {
        return dir;
      }
    }
  }

  throw new Error(
    [
      "未找到 PostgreSQL 16 二进制目录。",
      "请确认已安装 Homebrew postgresql@16（默认路径 /opt/homebrew/opt/postgresql@16/bin），或通过环境变量 PG16_BIN 指定包含 initdb / pg_ctl / createdb / pg_isready 的目录。",
    ].join(" "),
  );
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() =>
          reject(new Error("无法为临时 PostgreSQL 分配空闲端口")),
        );
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

function assertPortAvailable(port, label) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", (err) => {
      if (getErrorCode(err) === "EADDRINUSE") {
        reject(
          new Error(
            `端口 ${port}（${label}）已被占用，请先停止占用 127.0.0.1:${port} 的进程后再运行 E2E。`,
          ),
        );
        return;
      }
      reject(
        new Error(
          `检查端口 ${port}（${label}）失败：${err instanceof Error ? err.message : String(err)}`,
        ),
      );
    });
    server.listen(port, "127.0.0.1", () => {
      server.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  });
}

function runBlocking(bin, args, { cwd = repoRoot, env = process.env, label = path.basename(bin) } = {}) {
  log(`执行 ${label}: ${bin} ${args.join(" ")}`);
  const result = spawnSync(bin, args, {
    cwd,
    env,
    stdio: ["ignore", "inherit", "inherit"],
  });
  if (result.error) {
    throw new Error(`${label} 启动失败：${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${label} 失败，退出码 ${result.status ?? "unknown"}`);
  }
}

function appendBounded(target, chunk) {
  target.push(chunk);
  let total = target.reduce((sum, item) => sum + item.length, 0);
  while (total > MAX_LOG_CHARS && target.length > 1) {
    total -= target.shift().length;
  }
}

function startBackgroundProcess(name, bin, args, { cwd = repoRoot, env = process.env } = {}) {
  const chunks = [];
  log(`启动 ${name}: ${bin} ${args.join(" ")}`);
  const child = spawn(bin, args, {
    cwd,
    env,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });

  const onChunk = (chunk) => {
    const text = chunk.toString("utf8");
    appendBounded(chunks, text);
    if (VERBOSE) {
      process.stdout.write(`[${name}] ${text}`);
    }
  };
  child.stdout?.on("data", onChunk);
  child.stderr?.on("data", onChunk);

  let exited = false;
  let exitInfo = null;
  child.on("error", (err) => {
    appendBounded(chunks, `\n[spawn error] ${err.message}\n`);
    if (!child.pid) {
      exited = true;
      exitInfo = { code: null, signal: null };
    }
  });
  child.once("exit", (code, signal) => {
    exited = true;
    exitInfo = { code, signal };
  });
  child.once("close", (code, signal) => {
    if (!exited) {
      exited = true;
      exitInfo = { code, signal };
    }
  });

  return {
    name,
    child,
    get exited() {
      return exited;
    },
    get exitInfo() {
      return exitInfo;
    },
    getLogs() {
      return chunks.join("");
    },
  };
}

function dumpProcessLogs(handle) {
  if (!handle) return;
  const logs = handle.getLogs().trim();
  if (!logs) return;
  const exitText = handle.exited
    ? ` (exit code=${handle.exitInfo?.code ?? "null"}, signal=${handle.exitInfo?.signal ?? "null"})`
    : "";
  process.stderr.write(`\n----- ${handle.name} logs${exitText} -----\n${logs}\n----- end ${handle.name} logs -----\n`);
}

async function waitForHttpOk(url, { timeoutMs = 60_000, processHandle = null, label = url } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;

  while (Date.now() < deadline) {
    if (processHandle && processHandle.exited) {
      dumpProcessLogs(processHandle);
      const info = processHandle.exitInfo;
      throw new Error(
        `${label} 进程提前退出（code=${info?.code ?? "null"}, signal=${info?.signal ?? "null"}），无法继续。`,
      );
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      try {
        const response = await fetch(url, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
        });
        await response.arrayBuffer().catch(() => {});
        if (response.status === 200) {
          return;
        }
        lastError = new Error(`HTTP ${response.status}`);
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      lastError = error;
    }

    await sleep(500);
  }

  if (processHandle) {
    dumpProcessLogs(processHandle);
  }
  const reason = lastError instanceof Error ? lastError.message : String(lastError ?? "未知错误");
  throw new Error(`等待 ${label}（${url}）就绪超时（${timeoutMs}ms）：${reason}`);
}

function terminateProcessGroup(handle) {
  return new Promise((resolve) => {
    const child = handle?.child;
    if (!child || !child.pid) {
      resolve();
      return;
    }
    const pid = child.pid;
    const isDetached = process.platform !== "win32";

    const sendSignal = (signal) => {
      try {
        if (isDetached) {
          process.kill(-pid, signal);
        } else {
          child.kill(signal);
        }
      } catch {
        // 进程或进程组已退出
      }
    };

    if (child.exitCode !== null || child.signalCode !== null) {
      sendSignal("SIGKILL");
      resolve();
      return;
    }

    let settled = false;
    let killTimer = null;
    let hardTimer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (killTimer) clearTimeout(killTimer);
      if (hardTimer) clearTimeout(hardTimer);
      resolve();
    };

    child.once("exit", () => {
      sendSignal("SIGKILL");
      finish();
    });

    sendSignal("SIGTERM");
    killTimer = setTimeout(() => {
      if (settled) return;
      sendSignal("SIGKILL");
      hardTimer = setTimeout(finish, 1500);
    }, 3000);
  });
}

function runForeground(bin, args, { cwd = repoRoot, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd,
      env,
      stdio: "inherit",
    });
    foregroundChild = child;
    child.once("error", (err) => {
      foregroundChild = null;
      reject(err);
    });
    child.once("exit", (code, signal) => {
      foregroundChild = null;
      if (signal) {
        resolve(1);
        return;
      }
      resolve(code ?? 1);
    });
  });
}

let activeChildren = [];
let foregroundChild = null;
let tmpDir = null;
let pgDataDir = null;
let pgCtlBin = null;
let pgStopping = false;
let cleanupPromise = null;
let shuttingDown = false;

async function cleanup() {
  if (cleanupPromise) return cleanupPromise;
  cleanupPromise = (async () => {
    for (let i = activeChildren.length - 1; i >= 0; i -= 1) {
      await terminateProcessGroup(activeChildren[i]);
    }
    activeChildren = [];

    if (pgCtlBin && pgDataDir && fs.existsSync(pgDataDir) && !pgStopping) {
      pgStopping = true;
      try {
        const stopResult = spawnSync(
          pgCtlBin,
          ["-D", pgDataDir, "stop", "-m", "fast"],
          { encoding: "utf8" },
        );
        if (stopResult.status !== 0 && VERBOSE) {
          process.stderr.write(
            `[run-e2e] pg_ctl stop returned ${stopResult.status}: ${stopResult.stderr ?? ""}\n`,
          );
        }
      } catch (err) {
        if (VERBOSE) {
          process.stderr.write(
            `[run-e2e] failed to stop PostgreSQL: ${err instanceof Error ? err.message : String(err)}\n`,
          );
        }
      }
    }

    if (tmpDir && fs.existsSync(tmpDir)) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch (err) {
        if (VERBOSE) {
          process.stderr.write(
            `[run-e2e] failed to remove temp directory ${tmpDir}: ${err instanceof Error ? err.message : String(err)}\n`,
          );
        }
      }
    }
  })();
  return cleanupPromise;
}

async function handleSignal(signalName, exitCode) {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`收到 ${signalName}，开始清理临时环境...`);
  if (foregroundChild && foregroundChild.exitCode === null) {
    try {
      foregroundChild.kill("SIGTERM");
    } catch {
      // ignore
    }
  }
  await cleanup();
  process.exit(exitCode);
}

process.on("SIGINT", () => {
  void handleSignal("SIGINT", 130);
});
process.on("SIGTERM", () => {
  void handleSignal("SIGTERM", 143);
});

async function main() {
  let exitCode = 0;

  try {
    const pgBin = findPg16BinDir();
    const pgInitdb = path.join(pgBin, "initdb");
    const pgCtl = path.join(pgBin, "pg_ctl");
    const pgCreatedb = path.join(pgBin, "createdb");
    const pgIsReady = path.join(pgBin, "pg_isready");
    pgCtlBin = pgCtl;

    log(`使用 PostgreSQL 16 二进制目录: ${pgBin}`);
    await assertPortAvailable(API_PORT, "后端 API");
    await assertPortAvailable(WEB_PORT, "前端服务");

    const pgPort = await getFreePort();
    log(`为临时 PostgreSQL 分配端口: ${pgPort}`);

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "trend-workbench-e2e-pg16-"));
    pgDataDir = path.join(tmpDir, "data");
    const pgLogFile = path.join(tmpDir, "postgres.log");

    runBlocking(
      pgInitdb,
      [
        "-D",
        pgDataDir,
        "-U",
        "postgres",
        "-A",
        "trust",
        "--encoding=UTF8",
        "--locale=C",
      ],
      { label: "initdb" },
    );

    runBlocking(
      pgCtl,
      [
        "-D",
        pgDataDir,
        "-o",
        `-p ${pgPort} -h 127.0.0.1`,
        "-l",
        pgLogFile,
        "start",
      ],
      { label: "pg_ctl start" },
    );

    const pgDeadline = Date.now() + 30_000;
    let pgReady = false;
    while (Date.now() < pgDeadline) {
      const check = spawnSync(
        pgIsReady,
        ["-h", "127.0.0.1", "-p", String(pgPort), "-U", "postgres"],
        { encoding: "utf8" },
      );
      if (check.status === 0) {
        pgReady = true;
        break;
      }
      await sleep(250);
    }
    if (!pgReady) {
      const pgLogs = fs.existsSync(pgLogFile)
        ? fs.readFileSync(pgLogFile, "utf8")
        : "(no postgres.log)";
      throw new Error(`PostgreSQL 16 未在 30 秒内就绪：\n${pgLogs}`);
    }

    runBlocking(
      pgCreatedb,
      ["-h", "127.0.0.1", "-p", String(pgPort), "-U", "postgres", "trend_workbench_e2e"],
      { label: "createdb" },
    );

    const sharedEnv = {
      ...process.env,
      DATABASE_URL: `${DB_SCHEME}://postgres@127.0.0.1:${pgPort}/trend_workbench_e2e`,
      JWT_SECRET,
      COLLECTION_NETWORK_MODE: "offline",
      APP_ENV: "development",
      VOC_ARTIFACTS_DIR: path.join(repoRoot, "voc_pipeline", "artifacts", "run-20261029-v2"),
      INSIGHT_VIRAL_DIR: path.join(repoRoot, "insight_pipeline", "tiktok_viral"),
      INSIGHT_REPORTS_DIR: path.join(
        repoRoot,
        "tools",
        "insight-reports",
        "tiktok-viral-topic",
        "2026-10-31",
      ),
      PYTHONUNBUFFERED: "1",
    };

    runBlocking("uv", ["run", "alembic", "upgrade", "head"], {
      cwd: apiDir,
      env: sharedEnv,
      label: "alembic upgrade head",
    });

    runBlocking(
      "uv",
      ["run", "python", "-m", "data_intelligence_hub.scripts.seed_topic_radar"],
      {
        cwd: apiDir,
        env: sharedEnv,
        label: "seed_topic_radar",
      },
    );

    const backend = startBackgroundProcess(
      "api",
      "uv",
      [
        "run",
        "uvicorn",
        "data_intelligence_hub.main:app",
        "--host",
        "127.0.0.1",
        "--port",
        String(API_PORT),
      ],
      { cwd: apiDir, env: sharedEnv },
    );
    activeChildren.push(backend);

    await waitForHttpOk(`${API_ORIGIN}/api/health`, {
      timeoutMs: 60_000,
      processHandle: backend,
      label: "后端 API /api/health",
    });
    log(`后端 API 就绪: ${API_ORIGIN}`);

    // 构建前端时故意注入死端口 API_INTERNAL_URL，验证代理在运行时读取环境变量且未烘焙到构建产物；
    // 明确移除 NEXT_PUBLIC_API_URL，使浏览器始终走同源相对路径 /api/*。
    const frontendBuildEnv = {
      ...sharedEnv,
      API_INTERNAL_URL: BUILD_TIME_DEAD_API_ORIGIN,
      JWT_SECRET,
      COLLECTION_NETWORK_MODE: "offline",
      APP_ENV: "development",
      NEXT_TELEMETRY_DISABLED: "1",
    };
    delete frontendBuildEnv.NEXT_PUBLIC_API_URL;

    runBlocking("pnpm", ["--dir", "apps/trend-workbench", "build"], {
      cwd: repoRoot,
      env: frontendBuildEnv,
      label: "前端 next build",
    });

    const frontendStartEnv = {
      ...sharedEnv,
      API_INTERNAL_URL: API_ORIGIN,
      JWT_SECRET,
      COLLECTION_NETWORK_MODE: "offline",
      APP_ENV: "development",
      PORT: String(WEB_PORT),
      HOSTNAME: "127.0.0.1",
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
    };
    delete frontendStartEnv.NEXT_PUBLIC_API_URL;

    const frontend = startBackgroundProcess(
      "web",
      "pnpm",
      [
        "--dir",
        "apps/trend-workbench",
        "exec",
        "next",
        "start",
        "-H",
        "127.0.0.1",
        "-p",
        String(WEB_PORT),
      ],
      { cwd: repoRoot, env: frontendStartEnv },
    );
    activeChildren.push(frontend);

    await waitForHttpOk(`${WEB_ORIGIN}/login`, {
      timeoutMs: 60_000,
      processHandle: frontend,
      label: "前端 /login",
    });
    log(`前端服务就绪: ${WEB_ORIGIN}`);

    const playwrightEnv = {
      ...process.env,
      PLAYWRIGHT_BASE_URL: WEB_ORIGIN,
      PLAYWRIGHT_SKIP_WEBSERVER: "1",
      E2E_DEMO_EMAIL: DEMO_EMAIL,
      E2E_DEMO_PASSWORD: DEMO_PASSWORD,
      JWT_SECRET,
    };

    const forwardedArgs = process.argv.slice(2);
    const playwrightArgs = [
      "--dir",
      "apps/trend-workbench",
      "exec",
      "playwright",
      "test",
      ...forwardedArgs,
    ];
    log(`运行 Playwright: pnpm ${playwrightArgs.join(" ")}`);
    exitCode = await runForeground("pnpm", playwrightArgs, {
      cwd: repoRoot,
      env: playwrightEnv,
    });

    if (exitCode !== 0) {
      log(`Playwright 失败（退出码 ${exitCode}），输出服务端日志以便排查：`);
      dumpProcessLogs(backend);
      dumpProcessLogs(frontend);
    }
  } catch (error) {
    process.stderr.write(
      `[run-e2e] 执行失败: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`,
    );
    exitCode = 1;
  } finally {
    if (!shuttingDown) {
      await cleanup();
    }
  }

  return exitCode;
}

main()
  .then((code) => {
    process.exit(code);
  })
  .catch((error) => {
    process.stderr.write(
      `[run-e2e] 未捕获异常: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`,
    );
    cleanup()
      .catch(() => {})
      .finally(() => process.exit(1));
  });
