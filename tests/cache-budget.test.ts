import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

test("all worktrees share the retained snapshot budget", async () => {
  const dir = await mkdtemp(join(tmpdir(), "uncontainer-budget-"));
  const first = join(dir, "primary");
  const second = join(dir, "linked");
  const env = {
    ...process.env,
    XDG_CACHE_HOME: join(dir, "cache"),
    UNKERNEL_CACHE_DIR:
      process.env.UNKERNEL_CACHE_DIR ||
      join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "unkernel"),
  };
  const entry = join(import.meta.dir, "../src/cli.ts");
  async function command(cwd: string, command: string[]) {
    const child = Bun.spawn(command, {
      cwd,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    if (code !== 0) throw new Error(stderr);
    return stdout;
  }
  function cli(cwd: string, ...args: string[]) {
    return command(cwd, [process.execPath, entry, ...args]);
  }
  function configure(cwd: string, limit: string) {
    return writeFile(
      join(cwd, "uncontainer.json"),
      JSON.stringify({
        cacheMaxSize: limit,
        profiles: { a: { caches: ["a"] }, b: { caches: ["b"] } },
      }),
    );
  }
  function fill(cwd: string, name: string, kib: number) {
    return cli(
      cwd,
      "run",
      "--profile",
      name,
      "--",
      "sh",
      "-ec",
      `dd if=/dev/urandom of=$HOME/.cache/${name}/blob bs=1024 count=${kib} 2>/dev/null`,
    );
  }
  try {
    await mkdir(first);
    await command(first, ["git", "init", "-q"]);
    await configure(first, "80KiB");
    await command(first, ["git", "add", "uncontainer.json"]);
    await command(first, [
      "git",
      "-c",
      "user.email=test@example.org",
      "-c",
      "user.name=Test",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "Fixture",
    ]);
    await command(first, ["git", "worktree", "add", "--detach", second]);
    await configure(second, "1GiB");
    const stats = async (cwd: string) =>
      JSON.parse(await cli(cwd, "cache", "stats", "--json"));
    expect(await stats(second)).toEqual({
      retainedBytes: 0,
      limitBytes: 81920,
      snapshots: [],
    });
    await Promise.all([fill(first, "a", 56), fill(second, "b", 56)]);
    const retained = await stats(first);
    expect(retained.snapshots).toHaveLength(1);
    expect(retained.retainedBytes).toBeGreaterThan(56000);
    expect(retained.retainedBytes).toBeLessThanOrEqual(retained.limitBytes);
    expect(await stats(second)).toEqual(retained);
    // Oversized candidates preserve the previous good copy and command exit status.
    await fill(second, retained.snapshots[0].name, 96);
    expect(await stats(first)).toEqual(retained);
    await configure(first, "0B");
    await fill(second, "a", 1);
    expect(await stats(second)).toEqual({
      retainedBytes: 0,
      limitBytes: 0,
      snapshots: [],
    });
    await configure(first, "oops");
    await expect(stats(second)).rejects.toThrow("cacheMaxSize");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);
