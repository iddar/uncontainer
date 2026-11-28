import { describeNetwork } from "./network.js";
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  statSync,
  unlinkSync,
} from "node:fs";
import {
  createServer,
  request,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { finished } from "node:stream/promises";
import { Writable } from "node:stream";
import { openWorktree, type Forward, type BootOptions } from "./worktree.js";

import { currentRoot, defaultDistro, type Distro } from "./project.js";

type SessionRow = { id: string; root: string };
type Status = {
  branch?: string;
  rootId?: string | null;
  profile?: string;
  caches?: string[];
  distro?: Distro;
  cpus?: number;
  network?: BootOptions["network"];
  uptime?: number;
  rss?: number;
  forwards: Forward[];
};
function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
function errorCode(error: unknown) {
  return error instanceof Error && "code" in error ? String(error.code) : "";
}
const uid = process.getuid?.();
if (uid === undefined) throw new Error("Sessions require a POSIX host");
const currentDirectory = `/tmp/uncontainer-${uid}`;
const legacyDirectory = `/tmp/uncointainer-${uid}`;
// Existing workers listen on sockets inside the original registry directory.
const directory =
  !existsSync(currentDirectory + "/sessions.sqlite") &&
  existsSync(legacyDirectory + "/sessions.sqlite")
    ? legacyDirectory
    : currentDirectory;
function registry() {
  mkdirSync(directory, { mode: 0o700, recursive: true });
  const info = lstatSync(directory);
  if (!info.isDirectory() || info.uid !== uid || info.mode & 0o077) {
    throw new Error(
      "The session directory must be private and owned by the current user",
    );
  }
  const db = new Database(directory + "/sessions.sqlite", { create: true });
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec(
    "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, root TEXT UNIQUE NOT NULL)",
  );
  return db;
}

function snapshotBranch(root: string) {
  const git = (...args: string[]) =>
    spawnSync("git", ["-C", root, ...args], {
      encoding: "utf8",
    }).stdout?.trim();
  const branch = git("symbolic-ref", "--quiet", "--short", "HEAD");
  if (branch) return branch;
  const commit = git("rev-parse", "--verify", "--short", "HEAD");
  return commit ? `HEAD@${commit}` : "—";
}

function duration(seconds?: number) {
  if (seconds === undefined || !Number.isFinite(seconds)) return "—";
  const n = Math.floor(seconds);
  if (n < 60) return `${n}s`;
  if (n < 3600) return `${Math.floor(n / 60)}m ${n % 60}s`;
  return `${Math.floor(n / 3600)}h ${Math.floor((n % 3600) / 60)}m`;
}

function directoryId(path: string) {
  const stat = statSync(path, { bigint: true });
  return stat.isDirectory() ? `${stat.dev}:${stat.ino}` : null;
}

function worktreeState(root: string, originalId?: string | null) {
  try {
    const current = directoryId(root);
    if (!current || (originalId && current !== originalId))
      return "path replaced";
    return null;
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(errorCode(error)))
      return "worktree removed";
    return "path unavailable";
  }
}

async function listSessions(db: Database, json: boolean) {
  const sessions = [];
  const rowsByRoot = db
    .query<SessionRow, []>("SELECT * FROM sessions ORDER BY root")
    .all();
  // Bound open sockets. Await the whole batch before releasing the registry on error.
  const batchSize = 8;
  for (let i = 0; i < rowsByRoot.length; i += batchSize) {
    const results = await Promise.allSettled(
      rowsByRoot.slice(i, i + batchSize).map(async (row) => {
        const status = await live(db, row);
        if (!status) return;
        // Workers predating configurable CPU and network always used one offline vCPU.
        return {
          id: row.id,
          branch: status.branch === "—" ? null : (status.branch ?? null),
          worktree: row.root,
          worktreeState: worktreeState(row.root, status.rootId) ?? "present",
          distro: status.distro ?? defaultDistro,
          ...(status.caches?.length && { caches: status.caches }),
          profile: status.profile ?? null,
          cpus: status.cpus ?? 1,
          network: describeNetwork(status.network ?? "none"),
          uptimeSeconds: status.uptime ?? null,
          rssBytes: status.rss ?? null,
          forwards: status.forwards,
        };
      }),
    );
    for (const result of results) {
      if (result.status === "rejected") throw result.reason;
      if (result.value) sessions.push(result.value);
    }
  }
  if (json) {
    console.log(JSON.stringify(sessions, null, 2));
    return;
  }
  if (!sessions.length) return;
  const rows = [
    [
      "ID",
      "BRANCH",
      "UPTIME",
      "RSS",
      "vCPU",
      "NETWORK",
      "PORTS (HOST→GUEST)",
      "WORKTREE",
    ],
  ];
  for (const s of sessions) {
    const rules = s.network.allow.map((p) => `${p.host}:${p.port}`).join(", ");
    rows.push([
      s.id,
      s.branch ?? "—",
      duration(s.uptimeSeconds ?? undefined),
      s.rssBytes === null ? "—" : `${Math.round(s.rssBytes / 2 ** 20)} MiB`,
      String(s.cpus),
      rules ? `allow ${rules}` : s.network.mode,
      s.forwards.map((p) => `${p.host}→${p.guest}`).join(", ") || "—",
      s.worktreeState === "present"
        ? s.worktree
        : `${s.worktree} [${s.worktreeState}]`,
    ]);
  }
  const widths = rows[0].map((_, i) =>
    rows.reduce((width, row) => Math.max(width, row[i].length), 0),
  );
  for (const row of rows) {
    console.log(
      row
        .map((cell, i) =>
          i === row.length - 1 ? cell : cell.padEnd(widths[i]),
        )
        .join("  "),
    );
  }
}

async function pruneSessions(db: Database, dryRun: boolean) {
  for (const row of db
    .query<SessionRow, []>("SELECT * FROM sessions ORDER BY root")
    .all()) {
    const status = await live(db, row, {}, !dryRun);
    if (!status) continue;
    const state = worktreeState(row.root, status.rootId);
    if (state !== "worktree removed" && state !== "path replaced") continue;
    if (!dryRun) {
      const res = await call(row.id, "/close");
      const message = await contents(res);
      if (res.statusCode !== 200) throw new Error(message);
    }
    console.log(
      `${dryRun ? "Would close" : "Closed"}  ${row.id}  ${row.root} [${state}]`,
    );
  }
}

function call(
  id: string,
  path: string,
  body?: string[],
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = request(
      { socketPath: directory + "/" + id, path, method: "POST", agent: false },
      resolve,
    );
    req.on("error", reject);
    req.end(JSON.stringify(body ?? {}));
  });
}

async function contents(response: IncomingMessage) {
  const chunks = [];
  for await (const chunk of response) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
}

function forget(db: Database, id: string) {
  db.query("DELETE FROM sessions WHERE id = ?").run(id);
  try {
    unlinkSync(directory + "/" + id);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
  }
}

async function live(
  db: Database,
  row: SessionRow | null,
  requested: BootOptions = {},
  cleanStale = true,
) {
  if (!row) return false;
  try {
    const response = await call(row.id, "/status");
    const message = await contents(response);
    if (response.statusCode !== 200) throw new Error(message);
    const active: Status = JSON.parse(message);
    if (
      requested.distro !== undefined &&
      requested.distro !== (active.distro ?? defaultDistro)
    )
      throw new Error(
        "This session is already open with a different distro. Close and reopen it to change --distro.",
      );
    if (
      requested.caches &&
      JSON.stringify(requested.caches) !== JSON.stringify(active.caches ?? [])
    )
      throw new Error("Close and reopen the session to change project caches.");
    if (requested.profile !== undefined && requested.profile !== active.profile)
      throw new Error(
        "This session is already open with a different profile. Close and reopen it to change profiles.",
      );
    if (
      requested.network !== undefined &&
      JSON.stringify(requested.network) !==
        JSON.stringify(active.network ?? "none")
    ) {
      throw new Error(
        "This session is already open with a different network policy. Close and reopen it to change outbound access.",
      );
    }
    if (requested.cpus !== undefined && requested.cpus !== (active.cpus ?? 1)) {
      throw new Error(
        `This session has ${active.cpus ?? 1} vCPU(s). Close and reopen it to change --cpus.`,
      );
    }
    if (
      requested.forwards?.some(
        (port) =>
          !active.forwards.some(
            (p) => p.host === port.host && p.guest === port.guest,
          ),
      )
    ) {
      throw new Error(
        "This session is already open with different ports. Close it before changing port forwards.",
      );
    }
    return active;
  } catch (error) {
    if (!["ENOENT", "ECONNREFUSED"].includes(errorCode(error))) throw error;
    if (cleanStale) forget(db, row.id);
    return false;
  }
}

function output(response: ServerResponse, channel: "out" | "err") {
  return new Writable({
    write(chunk, encoding, callback) {
      response.write(
        JSON.stringify([channel, chunk.toString("base64")]) + "\n",
        callback,
      );
    },
  });
}

async function worker(
  root: string,
  {
    caches = [],
    forwards = [],
    cpus = 1,
    network = "none",
    distro = defaultDistro,
    profile,
  }: BootOptions,
) {
  const db = registry();
  const id = randomUUID();
  const branch = snapshotBranch(root);
  const rootId = directoryId(".");
  let tree: Awaited<ReturnType<typeof openWorktree>>;
  let ready: Promise<void>;
  let closing = false;
  let syncing = false;
  let running = 0;
  let sync: () => Promise<string>;
  const server = createServer(async (req, res) => {
    try {
      await ready;
      if (closing) throw new Error("Session is closing");
      if (req.url === "/status") {
        return res.end(
          JSON.stringify({
            branch,
            rootId,
            uptime: process.uptime(),
            rss: process.memoryUsage.rss(),
            forwards,
            caches,
            profile,
            distro,
            cpus,
            network,
          }),
        );
      }
      if (syncing)
        throw new Error(
          "A session sync is in progress; retry after it finishes.",
        );
      if (req.url === "/sync") {
        if (worktreeState(root, rootId))
          throw new Error("Session worktree is missing or replaced.");
        if (running)
          throw new Error(
            "Wait for active session commands to finish before syncing.",
          );
        syncing = true;
        try {
          return res.end(await sync());
        } finally {
          syncing = false;
        }
      }
      if (req.url === "/close") {
        await shutdown();
        return res.end("OK");
      }
      if (req.url !== "/exec") throw new Error("Unknown session request");
      running++;
      try {
        const [file, ...args] = JSON.parse(await contents(req));
        const controller = new AbortController();
        res.once("close", () => controller.abort());
        res.writeHead(200);
        res.flushHeaders();
        const stdout = output(res, "out");
        const stderr = output(res, "err");
        const code = await tree.run(file, args, {
          stdout,
          stderr,
          signal: controller.signal,
        });
        stdout.end();
        stderr.end();
        await Promise.all([finished(stdout), finished(stderr)]);
        res.end(JSON.stringify(["exit", code]) + "\n");
      } finally {
        running--;
      }
    } catch (error) {
      if (res.headersSent)
        res.end(JSON.stringify(["error", errorMessage(error)]) + "\n");
      else {
        res.statusCode = 500;
        res.end(errorMessage(error));
      }
    }
  });
  async function shutdown() {
    if (closing) return;
    closing = true;
    server.close();
    try {
      if (tree) await tree.close();
    } finally {
      forget(db, id);
    }
  }
  server.listen(directory + "/" + id);
  await once(server, "listening");
  try {
    const claim = db
      .query("INSERT OR IGNORE INTO sessions VALUES (?, ?)")
      .run(id, root);
    if (!claim.changes) {
      server.close();
      console.log("EXISTS");
      return;
    }
    ready = openWorktree({ caches, forwards, cpus, network, distro }).then(
      async (value) => {
        tree = value;
        sync = await tree.prepareSync(branch !== "—");
      },
    );
    await ready;
    for (const sig of ["SIGTERM", "SIGINT"])
      process.once(sig, () => void shutdown());
    console.log("READY");
  } catch (error) {
    await shutdown();
    throw error;
  }
}

async function start(root: string, options: BootOptions) {
  const child = spawn(
    process.execPath,
    [
      Bun.isStandaloneExecutable ? "--session-worker" : import.meta.path,
      root,
      JSON.stringify(options),
    ],
    {
      cwd: root,
      detached: true,
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  const lines = createInterface({ input: child.stdout });
  try {
    const { value } = await lines[Symbol.asyncIterator]().next();
    if (value !== "READY" && value !== "EXISTS")
      throw new Error(value || "Session worker exited during startup");
  } finally {
    lines.close();
    child.stdout.destroy();
    child.unref();
  }
}

export async function session(
  action: string,
  args: string[],
  options: BootOptions = {},
) {
  const db = registry();
  try {
    if (action === "prune") {
      if (args.length && !(args.length === 1 && args[0] === "--dry-run")) {
        throw new Error("Usage: uncontainer session prune [--dry-run]");
      }
      await pruneSessions(db, args.length === 1);
      return 0;
    }
    if (action === "list") {
      if (args.length && !(args.length === 1 && args[0] === "--json"))
        throw new Error("Usage: uncontainer session list [--json]");
      await listSessions(db, args[0] === "--json");
      return 0;
    }
    if (
      !["open", "exec", "sync", "close"].includes(action) ||
      ((action === "open" || action === "sync") && args.length) ||
      (action === "close" && args.length > 1) ||
      (action === "exec" && (args[0] !== "--" || !args[1]))
    ) {
      throw new Error(
        "Usage: uncontainer session open | exec -- <command> | sync | list | prune [--dry-run] | close [id]",
      );
    }
    const byId = action === "close" && args.length === 1;
    const root = byId ? "" : currentRoot();
    const find = () =>
      byId
        ? db
            .query<SessionRow, [string]>("SELECT * FROM sessions WHERE id = ?")
            .get(args[0])
        : db
            .query<SessionRow, [string]>(
              "SELECT * FROM sessions WHERE root = ?",
            )
            .get(root);
    let row = find();
    if (!row || !(await live(db, row, options))) {
      if (action !== "open") throw new Error("No active session found");
      await start(root, options);
      row = find();
      if (!row || !(await live(db, row, options)))
        throw new Error("Session ended during startup");
    }
    if (action === "open") {
      console.log(row.id + "\t" + root);
      return 0;
    }
    const response = await call(row.id, "/" + action, args.slice(1));
    if (response.statusCode !== 200) throw new Error(await contents(response));
    if (action === "sync") {
      console.log(await contents(response));
      return 0;
    }
    if (action === "close") {
      await contents(response);
      return 0;
    }
    let pending = "";
    response.setEncoding("utf8");
    for await (const chunk of response) {
      const lines = (pending + chunk).split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        const [type, data] = JSON.parse(line);
        if (type === "exit") return data;
        if (type === "error") throw new Error(data);
        const target = type === "out" ? process.stdout : process.stderr;
        await new Promise((resolve, reject) => {
          target.write(Buffer.from(data, "base64"), (error) =>
            error ? reject(error) : resolve(undefined),
          );
        });
      }
    }
    throw new Error("Session closed before returning an exit status");
  } finally {
    db.close();
  }
}

export async function runSessionWorker() {
  try {
    const [root, options] = process.argv.slice(-2);
    await worker(root, JSON.parse(options));
  } catch (error) {
    console.log(errorMessage(error));
    process.exitCode = 1;
  }
}

if (import.meta.main && !Bun.isStandaloneExecutable) await runSessionWorker();
