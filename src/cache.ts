import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  createReadStream,
  createWriteStream,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { createKernel } from "unkernel/node";
import { currentRoot, distros, type Distro } from "./project.js";
import { parseSizeBytes } from "./size.js";

type Kernel = Awaited<ReturnType<typeof createKernel>>;
const guestRoot = "/home/user/.cache";

function generation(stat: ReturnType<typeof fileStat>) {
  return stat ? `${stat.dev}:${stat.ino}:${stat.ctimeNs}` : undefined;
}
function fileStat(path: string) {
  return statSync(path, { bigint: true, throwIfNoEntry: false });
}

function projectDirectory() {
  const git = spawnSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { encoding: "utf8" },
  );
  const project =
    git.status === 0 ? realpathSync(git.stdout.trimEnd()) : currentRoot();
  const projectId = createHash("sha256").update(project).digest("hex");
  return join(
    process.env.XDG_CACHE_HOME || join(homedir(), ".cache"),
    "uncontainer",
    "projects",
    projectId,
  );
}

// The first worktree is the primary checkout (or the bare repository itself).
// All branches read the same ceiling, including workers opened before an edit.
function cacheConfigPath() {
  const git = spawnSync("git", ["worktree", "list", "--porcelain", "-z"], {
    encoding: "utf8",
  });
  const primary =
    git.status === 0
      ? git.stdout.split("\0", 1)[0].slice("worktree ".length)
      : currentRoot();
  return join(primary, "uncontainer.json");
}

function cacheLimit(path: string) {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const value = JSON.parse(raw)?.cacheMaxSize;
  if (value === undefined) return null;
  const bytes = parseSizeBytes(value);
  if (bytes === undefined)
    throw new Error(
      `cacheMaxSize in ${path} must be a whole size such as 512MiB`,
    );
  return bytes;
}

function snapshots(root: string) {
  const snapshots = [];
  for (const distro of distros) {
    const dir = join(root, distro, "arm64");
    if (!fileStat(dir)) continue;
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".tar.gz")) continue;
      const path = join(dir, file);
      const { size, mtimeMs } = statSync(path);
      snapshots.push({ path, size, mtimeMs, distro, name: file.slice(0, -7) });
    }
  }
  return snapshots.sort(
    (a, b) => a.mtimeMs - b.mtimeMs || a.path.localeCompare(b.path),
  );
}

// Called under the project lock. During replacement, reserve only the new size.
function trim(
  root: string,
  limit: number,
  replacement?: { path: string; size: number },
) {
  const entries = snapshots(root).filter(
    (entry) => entry.path !== replacement?.path,
  );
  let used = entries.reduce(
    (sum, entry) => sum + entry.size,
    replacement?.size ?? 0,
  );
  for (const entry of entries) {
    if (used <= limit) break;
    rmSync(entry.path);
    used -= entry.size;
  }
}

export function projectCacheStats() {
  const root = projectDirectory();
  const limitBytes = cacheLimit(cacheConfigPath());
  const entries = fileStat(root) ? locked(root, () => snapshots(root)) : [];
  return {
    retainedBytes: entries.reduce((sum, entry) => sum + entry.size, 0),
    limitBytes,
    snapshots: entries.map(({ name, distro, size }) => ({
      name,
      distro,
      bytes: size,
    })),
  };
}

// All worktrees coordinate snapshot replacement and cleanup through this project lock.
function locked<T>(root: string, op: (db: Database) => T): T {
  const db = new Database(join(root, "publish.sqlite"), { create: true });
  try {
    db.exec("PRAGMA busy_timeout=5000");
    return db.transaction(() => op(db)).immediate();
  } finally {
    db.close();
  }
}
function epoch(db: Database) {
  return db.query<{ user_version: number }, []>("PRAGMA user_version").get()!
    .user_version;
}

export function cleanProjectCaches() {
  const root = projectDirectory();
  if (!fileStat(root)) return 0;
  return locked(root, (db) => {
    db.exec(`PRAGMA user_version=${(epoch(db) + 1) % 2147483647}`);
    let count = 0;
    for (const distro of distros) {
      const dir = join(root, distro, "arm64");
      if (!fileStat(dir)) continue;
      for (const file of readdirSync(dir)) {
        if (file.endsWith(".tar.gz")) {
          rmSync(join(dir, file));
          count++;
        } else if (file.endsWith(".tmp")) {
          rmSync(join(dir, file), { force: true });
        }
      }
    }
    return count;
  });
}

// The host only stores opaque archives. Extraction and symlink resolution happen in the guest.
export function projectCaches(vm: Kernel, distro: Distro, names: string[]) {
  const root = projectDirectory();
  const dir = join(root, distro, "arm64");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const configPath = cacheConfigPath();
  const initialLimit = cacheLimit(configPath);
  if (initialLimit !== null) locked(root, () => trim(root, initialLimit));
  const versions = new Map<string, string | undefined>();

  const epochs = new Map<string, number>();
  async function restore(name: string) {
    const path = join(dir, name + ".tar.gz");
    const snapshot = locked(root, (db) => {
      const currentEpoch = epoch(db);
      const version = generation(fileStat(path));
      if (epochs.get(name) === currentEpoch && version === versions.get(name))
        return;
      return {
        currentEpoch,
        version,
        fd: version ? openSync(path, "r") : undefined,
      };
    });
    if (!snapshot) return;
    const { currentEpoch, version, fd } = snapshot;
    if (fd === undefined) {
      const path = guestRoot + "/" + name;
      const made = await vm.exec("sh", [
        "-ec",
        'rm -rf "$1"; mkdir -p "$1"',
        "reset",
        path,
      ]);
      if (made.exitCode !== 0) throw new Error(made.stderr);
      versions.set(name, undefined);
      epochs.set(name, currentEpoch);
      return;
    }
    try {
      const child = await vm.spawn(
        "sh",
        [
          "-ec",
          `
        mkdir -p "$1"
        stage=$(mktemp -d "$1/.restore.XXXXXXXX")
        trap 'rm -rf "$stage"' EXIT
        tar -xzf - -C "$stage"
        test -d "$stage/$2"
        rm -rf "$1/$2"
        mv "$stage/$2" "$1/$2"
      `,
          "restore",
          guestRoot,
          name,
        ],
        { pty: false },
      );
      const input = Readable.toWeb(
        createReadStream(path, { fd, autoClose: false }),
      ) as unknown as ReadableStream<Uint8Array>;
      const [end, , err] = await Promise.all([
        child.ended,
        input.pipeTo(child.stdin),
        new Response(child.stderr).text(),
        new Response(child.stdout).text(),
      ]);
      if (end.type !== "exit" || end.code !== 0)
        throw new Error(`Could not restore cache ${name}: ${err}`);
      versions.set(name, version);
      epochs.set(name, currentEpoch);
    } finally {
      closeSync(fd);
    }
  }

  async function publish(name: string) {
    const path = join(dir, name + ".tar.gz");
    const tmp = join(dir, randomUUID() + ".tmp");
    const stagingLimit = cacheLimit(configPath);
    if (stagingLimit === 0) {
      locked(root, () => trim(root, 0));
      return;
    }
    try {
      const child = await vm.spawn(
        "sh",
        [
          "-ec",
          'mkdir -p "$1/$2"; exec tar -czf - -C "$1" "$2"',
          "publish",
          guestRoot,
          name,
        ],
        { pty: false },
      );
      await child.stdin.close();
      let bytes = 0;
      // Drain oversized candidates without filling the host disk with the excess.
      const archive =
        stagingLimit === null
          ? child.stdout
          : child.stdout.pipeThrough(
              new TransformStream<Uint8Array, Uint8Array>({
                transform(chunk, controller) {
                  bytes += chunk.byteLength;
                  if (bytes <= stagingLimit) controller.enqueue(chunk);
                },
              }),
            );
      const [end, , err] = await Promise.all([
        child.ended,
        archive.pipeTo(
          Writable.toWeb(createWriteStream(tmp, { flags: "wx", mode: 0o600 })),
        ),
        new Response(child.stderr).text(),
      ]);
      if (end.type !== "exit" || end.code !== 0)
        throw new Error(`Could not save cache ${name}: ${err}`);
      // Only the compare-and-rename needs a cross-process lock. A stale writer
      // keeps its private environment but cannot replace a newer snapshot.
      locked(root, (db) => {
        const limit = cacheLimit(configPath);
        if (limit !== null) trim(root, limit);
        if (
          (stagingLimit !== null && bytes > stagingLimit) ||
          epoch(db) !== epochs.get(name) ||
          generation(fileStat(path)) !== versions.get(name)
        )
          return;
        if (
          versions.get(name) &&
          spawnSync("cmp", ["-s", tmp, path]).status === 0
        )
          return;
        if (limit !== null) {
          const size = statSync(tmp).size;
          if (size > limit) return;
          trim(root, limit, { path, size });
        }
        renameSync(tmp, path);
        versions.set(name, generation(fileStat(path)));
      });
    } finally {
      rmSync(tmp, { force: true });
    }
  }

  // Commands in the same guest may overlap. Refresh/save only while its foreground is idle.
  let transition = Promise.resolve();
  let active = 0;
  let failed = false;
  function boundary(op: () => Promise<void>) {
    const result = transition.then(op);
    transition = result.catch(() => {});
    return result;
  }
  return async function withCaches(command: () => Promise<number>) {
    await boundary(async () => {
      if (active === 0) {
        for (const name of names) await restore(name);
        failed = false;
      }
      active++;
    });
    let code = 1;
    try {
      code = await command();
      return code;
    } finally {
      await boundary(async () => {
        if (code !== 0) failed = true;
        if (--active === 0 && !failed)
          for (const name of names) await publish(name);
      });
    }
  };
}
