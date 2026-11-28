import { createHash } from "node:crypto";
import { closeSync, constants, openSync } from "node:fs";
import { lstat, readlink, realpath } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import type { createKernel } from "unkernel/node";

type Kernel = Awaited<ReturnType<typeof createKernel>>;
const cwd = "/work";
const absent = "-";

// Avoid passing git or shell pathspecs back from the guest. Git supplies the candidates,
// including new source files, and the initial guest scan measures what tar really copied.
async function gitPaths(args: string[], input?: string) {
  const git = Bun.spawn(["git", ...args], {
    stdin: input === undefined ? "ignore" : new Blob([input]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [data, err, code] = await Promise.all([
    new Response(git.stdout).arrayBuffer(),
    new Response(git.stderr).text(),
    git.exited,
  ]);
  if (code && !(args[0] === "check-ignore" && code === 1))
    throw new Error(err || "Could not list worktree files");
  return new Set(
    new TextDecoder("utf-8", { fatal: true })
      .decode(data)
      .split("\0")
      .filter(
        (path) =>
          path &&
          !path
            .split("/")
            .some((part) =>
              [".", "..", ".git", "node_modules", ".venv", ""].includes(part),
            ),
      ),
  );
}

function sources() {
  return gitPaths([
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
  ]);
}

const safeParents = `
safe_parents() {
  [ -d /work ] && [ ! -L /work ] || return 1
  parent=\${1%/*}
  while [ "$parent" != "." ]; do
    [ ! -L "$parent" ] && { [ ! -e "$parent" ] || [ -d "$parent" ]; } || return 1
    parent=\${parent%/*}
  done
}
`;
const inspect =
  safeParents +
  `
# Collect ordinary files for a single sha256sum per batch. Unusual names
# use stdin individually so GNU and BusyBox filename escaping is immaterial.
for path do
  shift
  f="./$path"
  if ! safe_parents "$f"; then
    echo blocked
  elif [ -L "$f" ]; then
    target=$(readlink -n "$f" | sha256sum)
    echo "link:\${target%% *}"
  elif [ -f "$f" ]; then
    mode=file
    if [ -x "$f" ]; then mode=exec; fi
    case "$f" in
      *'\\'*|*'
'*) hash=$(sha256sum < "$f"); echo "$mode:\${hash%% *}" ;;
      *) echo "$mode"; set -- "$@" "$f" ;;
    esac
  elif [ -e "$f" ]; then echo blocked
  else echo -
  fi
done
if [ "$#" -gt 0 ]; then sha256sum "$@"; fi
`;

async function shell(vm: Kernel, script: string, ...args: string[]) {
  const result = await vm.exec("sh", ["-ec", script, "sync", ...args], { cwd });
  if (result.exitCode)
    throw new Error(result.stderr.trim() || "Guest sync failed");
  return result.stdout;
}

async function guestFiles(vm: Kernel, paths: string[]) {
  const files = new Map<string, string>();
  // Keep each guest command below the transport's argument-size limit.
  let offset = 0;
  while (offset < paths.length) {
    let bytes = 0;
    const batch = [];
    do {
      const path = paths[offset++];
      batch.push(path);
      bytes += Buffer.byteLength(path) + 1;
    } while (
      offset < paths.length &&
      bytes + Buffer.byteLength(paths[offset]) < 16000
    );
    const rows = (await shell(vm, inspect, ...batch)).trimEnd().split("\n");
    let hashRow = batch.length;
    for (let i = 0; i < batch.length; i++) {
      let stamp = rows[i];
      if (stamp === "file" || stamp === "exec") {
        const match = /^([a-f0-9]{64}) /.exec(rows[hashRow++] ?? "");
        if (!match) throw new Error("Invalid guest checksum listing");
        stamp += ":" + match[1];
      }
      files.set(batch[i], stamp);
    }
    if (rows.length !== hashRow)
      throw new Error("Incomplete guest file listing");
  }
  return files;
}

function missing(e: unknown) {
  return (
    e instanceof Error &&
    "code" in e &&
    (e.code === "ENOENT" || e.code === "ENOTDIR")
  );
}

type HostCache = Map<string, { identity: string; stamp: string }>;
async function hostFile(path: string, cache: HostCache) {
  const parent = dirname(resolve(path));
  try {
    if ((await realpath(parent)) !== parent)
      throw new Error(`Symlink ancestor: ${path}`);
    const stat = await lstat(path, { bigint: true });
    const identity = [
      stat.dev,
      stat.ino,
      stat.ctimeNs,
      stat.mtimeNs,
      stat.size,
      stat.mode,
    ].join(":");
    const seen = cache.get(path);
    if (seen?.identity === identity) return seen.stamp;
    if (stat.isDirectory()) return absent; // submodules and file-to-directory replacements
    if (stat.isSymbolicLink()) {
      return (
        "link:" +
        createHash("sha256")
          .update(await readlink(path, { encoding: "buffer" }))
          .digest("hex")
      );
    }
    if (!stat.isFile()) throw new Error(`Unsupported source file: ${path}`);
    const fd = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const hash = createHash("sha256");
      for await (const chunk of Bun.file(fd).stream()) hash.update(chunk);
      const stamp =
        (stat.mode & 0o111n ? "exec" : "file") + ":" + hash.digest("hex");
      cache.set(path, { identity, stamp });
      return stamp;
    } finally {
      closeSync(fd);
    }
  } catch (e) {
    if (missing(e)) {
      cache.delete(path);
      return absent;
    }
    throw e;
  }
}

async function stage(
  vm: Kernel,
  file: string,
  destination: string,
  stamp: string,
) {
  if (stamp.startsWith("link:")) {
    const target = await readlink(file);
    if ("link:" + createHash("sha256").update(target).digest("hex") !== stamp)
      throw new Error(`Host link changed during sync: ${file}`);
    await shell(vm, 'ln -s -- "$1" "$2"', target, destination);
    return;
  }
  const digest = stamp.split(":")[1];
  const mode = ((await lstat(file)).mode & 0o777).toString(8);
  const fd = openSync(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const child = await vm.spawn(
      "sh",
      [
        "-ec",
        'cat > "$1"; hash=$(sha256sum < "$1"); test "${hash%% *}" = "$2"; chmod "$3" "$1"',
        "stage",
        destination,
        digest,
        mode,
      ],
      { cwd, pty: false },
    );
    const [end] = await Promise.all([
      child.ended,
      Bun.file(fd).stream().pipeTo(child.stdin),
      new Response(child.stdout).arrayBuffer(),
      new Response(child.stderr).text(),
    ]);
    if (end.type !== "exit" || end.code !== 0)
      throw new Error(`Could not stage host file: ${file}`);
  } finally {
    closeSync(fd);
  }
}

export async function prepareSync(vm: Kernel, git: boolean) {
  if (!git)
    return async () => {
      throw new Error("Session sync requires a Git worktree");
    };
  let base: Map<string, string>;
  try {
    base = await guestFiles(vm, [...(await sources())]);
  } catch (error) {
    // Older worktrees and unsupported Git filenames can still run every ordinary command.
    return async () => {
      throw new Error(
        "Could not initialize session sync: " +
          (error instanceof Error ? error.message : error),
      );
    };
  }
  for (const [path, stamp] of base) if (stamp === "blocked") base.delete(path);
  const cache: HostCache = new Map();
  return async () => {
    const current = await sources();
    const omitted = [...base.keys()].filter((p) => !current.has(p));
    if (omitted.length) {
      const ignored = await gitPaths(
        ["check-ignore", "-z", "--stdin"],
        omitted.join("\0") + "\0",
      );
      for (const path of ignored) {
        base.delete(path);
        cache.delete(path);
      }
    }
    const changes = new Map<string, string>();
    for (const path of new Set([...current, ...base.keys()])) {
      const host = await hostFile(path, cache);
      // Removing a previously untracked file via a new ignore rule transfers no deletion.
      if (!current.has(path) && host !== absent) {
        base.delete(path);
        continue;
      }
      if (host !== (base.get(path) ?? absent)) changes.set(path, host);
    }
    if (!changes.size) return "Worktree is up to date.";
    const guest = await guestFiles(vm, [...changes.keys()]);
    const conflicts = [...changes].filter(
      ([p, host]) =>
        guest.get(p) === "blocked" ||
        (guest.get(p) !== (base.get(p) ?? absent) && guest.get(p) !== host),
    );
    if (conflicts.length)
      throw new Error(
        "Sync conflicts; reconcile these guest paths before retrying:\n" +
          conflicts.map(([p]) => JSON.stringify(p)).join("\n"),
      );

    const tmp = (
      await shell(vm, "mktemp -d ./.uncontainer-sync.XXXXXXXX")
    ).trim();
    try {
      const apply = new Map<string, string>();
      for (const [path, stamp] of changes) {
        if (guest.get(path) === stamp) continue; // also makes recovery from partial apply idempotent
        const staged = stamp === absent ? "" : tmp + "/" + apply.size;
        if (staged) await stage(vm, path, staged, stamp);
        apply.set(path, staged);
      }
      // Stage the entire delta first. Never recursively remove a guest directory.
      const latest = await guestFiles(vm, [...apply.keys()]);
      for (const [path, value] of latest) {
        if (value !== guest.get(path))
          throw new Error(`Guest file changed during sync: ${path}`);
      }
      for (const [path, staged] of apply) {
        await shell(
          vm,
          safeParents +
            `
          f="./$1"; safe_parents "$f"
          if [ -n "$2" ]; then mkdir -p "\${f%/*}"; mv -fT -- "$2" "$f"
          else rm -f -- "$f"; fi`,
          path,
          staged,
        );
      }
      for (const [path, stamp] of changes) {
        if (stamp === absent) base.delete(path);
        else base.set(path, stamp);
      }
      const lock = [...changes.keys()].some(
        (p) => basename(p) === "package-lock.json",
      );
      return (
        `Synced ${changes.size} path(s).` +
        (lock ? " package-lock.json changed; run npm ci in this session." : "")
      );
    } finally {
      await shell(vm, 'rm -rf -- "$1"', tmp);
    }
  };
}
