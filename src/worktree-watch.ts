import { watch, constants } from "node:fs";
import { lstat, open, realpath, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Readable } from "node:stream";
import type { createKernel } from "unkernel/node";

type Kernel = Awaited<ReturnType<typeof createKernel>>;

// Keep the guest copy writable for builds. Host edits are replayed inside the
// guest so an ordinary inotify watcher (including Vite) observes them.
export function watchWorktree(vm: Kernel, snapshot: Promise<void>) {
  const root = process.cwd();
  let active = true;
  let queue = snapshot;
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ignored = (name: string) =>
    name
      .split("/")
      .some((part) => [".git", "node_modules", ".vite", ".."].includes(part));
  async function sync(name: string) {
    const path = resolve(root, name);
    if (!path.startsWith(root + "/")) return;
    const parent = dirname(path);
    if ((await realpath(parent).catch(() => null)) !== parent) return;
    const stat = await lstat(path).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
    });
    const dest = "/work/" + name;
    if (!stat || stat.isDirectory()) {
      const result = await vm.exec(
        stat ? "mkdir" : "rm",
        stat ? ["-p", dest] : ["-rf", dest],
      );
      if (result.exitCode) throw new Error(result.stderr);
      if (stat?.isDirectory())
        for (const child of await readdir(path)) {
          const nested = name + "/" + child;
          if (active && !ignored(nested)) await sync(nested);
        }
      return;
    }
    if (!stat.isFile()) return;
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const child = await vm.spawn(
        "sh",
        [
          "-ec",
          'mkdir -p "$(dirname "$1")"; tmp=$(mktemp "$(dirname "$1")/.uc-edit.XXXXXX"); trap \'rm -f "$tmp"\' EXIT; cat > "$tmp"; chmod "$2" "$tmp"; mv -f "$tmp" "$1"',
          "sh",
          dest,
          (stat.mode & 0o777).toString(8),
        ],
        { pty: false },
      );
      const [end, err] = await Promise.all([
        child.ended,
        new Response(child.stderr).text(),
        new Response(child.stdout).arrayBuffer(),
        Readable.toWeb(file.createReadStream({ autoClose: false })).pipeTo(
          child.stdin,
        ),
      ]);
      if (end.type !== "exit" || end.code)
        throw new Error(err || "Guest write failed");
    } finally {
      await file.close();
    }
  }
  const watcher = watch(root, { recursive: true }, (_event, name) => {
    if (!name || ignored(name)) return;
    pending.add(name);
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      const batch = [...pending];
      pending.clear();
      queue = queue.then(async () => {
        for (const file of batch)
          if (active)
            await sync(file).catch((error) =>
              console.error(`Could not sync ${file}: ${error.message}`),
            );
      });
    }, 40);
  });
  return async () => {
    active = false;
    clearTimeout(timer);
    watcher.close();
    await queue;
  };
}
