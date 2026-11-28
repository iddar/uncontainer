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
  realpathSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { createKernel } from "unkernel/node";
import { currentRoot, type Distro } from "./project.js";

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
    for (const distro of ["debian", "alpine"]) {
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
  const versions = new Map<string, string | undefined>();

  const epochs = new Map<string, number>();
  const fingerprints = new Map<string, string>();

  // Fingerprint the private guest tree without reading package contents. Include
  // inode change time so restoring a file's mtime cannot hide an ordinary rewrite.
  // Ignore atime: reads by tar and the commands themselves can update it.
  async function fingerprint(name: string) {
    const path = guestRoot + "/" + name;
    const args =
      distro === "debian"
        ? [path, "-printf", "%p\\0%D:%i:%y:%m:%U:%G:%n:%s:%T@:%C@\\0"]
        : [
            path,
            "-print0",
            "-exec",
            "stat",
            "-c",
            "%d:%i:%f:%u:%g:%h:%s:%y:%z",
            "{}",
            "+",
          ];
    const child = await vm.spawn("find", args, { pty: false });
    await child.stdin.close();
    const hash = createHash("sha256");
    const [end, , err] = await Promise.all([
      child.ended,
      child.stdout.pipeTo(
        new WritableStream({
          write(chunk) {
            hash.update(chunk);
          },
        }),
      ),
      new Response(child.stderr).text(),
    ]);
    // If files disappeared mid-scan or find/stat could not read an entry,
    // take the normal publication path instead of treating a partial scan as clean.
    if (end.type === "exit" && end.code === 0 && !err)
      return hash.digest("hex");
  }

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
    fingerprints.delete(name);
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
      const restored = await fingerprint(name);
      if (restored) fingerprints.set(name, restored);
      versions.set(name, version);
      epochs.set(name, currentEpoch);
    } finally {
      closeSync(fd);
    }
  }

  async function publish(name: string) {
    const path = join(dir, name + ".tar.gz");
    const signature = await fingerprint(name);
    if (signature && signature === fingerprints.get(name)) return;
    fingerprints.delete(name);
    const tmp = join(dir, randomUUID() + ".tmp");
    try {
      const child = await vm.spawn(
        "sh",
        [
          "-ec",
          'mkdir -p "$1/$2"; exec tar -cf - -C "$1" "$2"',
          "publish",
          guestRoot,
          name,
        ],
        { pty: false },
      );
      await child.stdin.close();
      const [end, , err] = await Promise.all([
        child.ended,
        pipeline(
          child.stdout,
          createGzip({ level: 1 }),
          createWriteStream(tmp, { flags: "wx", mode: 0o600 }),
        ),
        new Response(child.stderr).text(),
      ]);
      if (end.type !== "exit" || end.code !== 0)
        throw new Error(`Could not save cache ${name}: ${err}`);
      // Only the compare-and-rename needs a cross-process lock. A stale writer
      // keeps its private environment but cannot replace a newer snapshot.
      locked(root, (db) => {
        if (
          epoch(db) !== epochs.get(name) ||
          generation(fileStat(path)) !== versions.get(name)
        )
          return;
        if (
          !versions.get(name) ||
          spawnSync("cmp", ["-s", tmp, path]).status !== 0
        ) {
          renameSync(tmp, path);
          versions.set(name, generation(fileStat(path)));
        }
        if (signature) fingerprints.set(name, signature);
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
