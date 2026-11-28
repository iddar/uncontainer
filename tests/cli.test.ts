import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const entrypoint = join(import.meta.dir, "../src/cli.ts");

function cli(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, entrypoint, ...args], {
    cwd,
    timeout: 120_000,
  });
  if (result.signalCode) throw new Error(String(result.signalCode));
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

test("help works at every command level before dispatch", () => {
  for (const topic of [
    "",
    "run",
    "session",
    "session open",
    "session exec",
    "session list",
    "session close",
    "session prune",
    "profile",
    "profile list",
    "cache",
    "cache stats",
    "cache clean",
    "https",
    "https enable",
    "https disable",
    "https proxy",
    "update",
    "update cli",
    "update image",
  ]) {
    const args = topic ? topic.split(" ") : [];
    const result = cli(tmpdir(), ...args, "--help");
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout.split("\n")[0]).toBe(
      ["uncontainer", ...args].join(" "),
    );
    expect(result.stdout).toContain("Examples\n");
    expect(Bun.stripANSI(result.stdout)).toBe(result.stdout);
  }
  expect(cli(tmpdir(), "run", "-h").stdout).toContain("--publish");
  expect(cli(tmpdir(), "--version").stdout).toMatch(
    /^uncontainer (dev|v[0-9][^\s]*)\n$/,
  );
});

test("run forwards output and exit status and preserves the checkout", async () => {
  const root = await mkdtemp(join(tmpdir(), "uncontainer-ci-"));
  try {
    expect(cli(root, "run", "--", "echo", "--help", "--version").stdout).toBe(
      "--help --version\n",
    );
    expect(cli(root, "run", "--", "nproc").stdout).toBe("1\n");
    expect(cli(root, "run", "--cpus", "4", "--", "nproc").stdout).toBe("4\n");
    for (const value of ["0", "-1", "1.5", "17", "abc"]) {
      expect(cli(root, "run", "--cpus", value, "--", "nproc").code).toBe(2);
    }
    await writeFile(join(root, "message.txt"), "original");
    expect(
      cli(
        root,
        "run",
        "--",
        "sh",
        "-ec",
        "cat message.txt; echo changed > message.txt; echo warning >&2; exit 7",
      ),
    ).toEqual({
      code: 7,
      stdout: "original",
      stderr: "warning\n",
    });
    expect(await readFile(join(root, "message.txt"), "utf8")).toBe("original");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 130_000);

test("session state survives between commands and can be closed by ID after worktree removal", async () => {
  const root = await mkdtemp(join(tmpdir(), "uncontainer-agent-"));
  let id = "";
  try {
    expect(cli(root, "session", "open", "--allow", "bad:0").code).toBe(2);
    expect(
      cli(
        root,
        "session",
        "open",
        "--network",
        "full",
        "--allow",
        "example.com:443",
      ).code,
    ).toBe(2);
    const opened = cli(
      root,
      "session",
      "open",
      "--cpus",
      "2",
      "--allow",
      "192.0.2.1:443",
    );
    expect(opened.code).toBe(0);
    id = opened.stdout.split("\t")[0];
    const listing = () =>
      JSON.parse(cli(tmpdir(), "session", "list", "--json").stdout) as Array<{
        id: string;
        worktreeState: string;
      }>;
    expect(listing().find((s) => s.id === id)).toMatchObject({
      cpus: 2,
      network: { mode: "allow", allow: [{ host: "192.0.2.1", port: 443 }] },
      worktreeState: "present",
      forwards: [],
      uptimeSeconds: expect.any(Number),
      rssBytes: expect.any(Number),
    });
    expect(
      cli(tmpdir(), "session", "list")
        .stdout.split("\n")
        .find((line) => line.startsWith(id)),
    ).toContain("allow 192.0.2.1:443");
    expect(cli(root, "session", "open", "--cpus", "2").stdout).toBe(
      opened.stdout,
    );
    expect(
      cli(root, "session", "open", "--allow", "192.0.2.1:443").stdout,
    ).toBe(opened.stdout);
    expect(cli(root, "session", "open", "--network", "full").code).toBe(1);
    expect(cli(root, "session", "open", "--network", "none").code).toBe(1);
    expect(cli(root, "session", "open", "--cpus", "1").code).toBe(1);
    expect(cli(root, "session", "exec", "--", "nproc").stdout).toBe("2\n");
    expect(cli(root, "session", "open").stdout).toBe(opened.stdout);
    expect(
      cli(root, "session", "exec", "--", "sh", "-c", "echo ready > marker")
        .code,
    ).toBe(0);
    expect(cli(root, "session", "exec", "--", "cat", "marker").stdout).toBe(
      "ready\n",
    );
    await rm(root, { recursive: true });
    expect(listing().find((s) => s.id === id)?.worktreeState).toBe(
      "worktree removed",
    );
    expect(cli(tmpdir(), "session", "prune", "--dry-run").stdout).toContain(id);
    expect(cli(tmpdir(), "session", "list").stdout).toContain(id);
    expect(cli(tmpdir(), "session", "close", id).code).toBe(0);
    expect(cli(tmpdir(), "session", "list").stdout).not.toContain(id);
    id = "";
  } finally {
    if (id) cli(tmpdir(), "session", "close", id);
    await rm(root, { recursive: true, force: true });
  }
}, 130_000);

test("profiles resolve from the worktree root and sessions retain their effective settings", async () => {
  const root = await mkdtemp(join(tmpdir(), "uncontainer-profile-"));
  const app = join(root, "app");
  const config = join(root, "uncontainer.json");
  let id = "";
  try {
    expect(Bun.spawnSync(["git", "init", "-q"], { cwd: root }).exitCode).toBe(
      0,
    );
    await mkdir(app);
    await writeFile(
      config,
      JSON.stringify({
        profiles: {
          deps: {
            distro: "alpine",
            cpus: 2,
            memory: "512MiB",
            allow: ["192.0.2.1:443"],
          },
          other: { network: "full" },
          invalid: { network: "full", allow: [] },
        },
      }),
    );
    expect(
      cli(app, "run", "--profile", "missing", "--", "nproc").stderr,
    ).toContain("Unknown profile");
    expect(
      cli(app, "run", "--profile", "invalid", "--", "nproc").code,
    ).not.toBe(0);
    expect(cli(app, "run", "--profile", "deps", "--", "nproc").stdout).toBe(
      "2\n",
    );
    expect(
      cli(app, "run", "--cpus", "1", "--profile", "deps", "--", "nproc").stdout,
    ).toBe("1\n");
    const inspect = [
      "--",
      "sh",
      "-ec",
      '. /etc/os-release; echo "$ID"; cat marker',
    ];
    await writeFile(join(app, "marker"), "ready");
    expect(cli(app, "run", "--profile", "deps", ...inspect).stdout).toBe(
      "alpine\nready",
    );
    expect(
      cli(app, "run", "--profile", "deps", "--distro", "debian", ...inspect)
        .stdout,
    ).toBe("debian\nready");
    expect(cli(app, "run", ...inspect).stdout).toBe("debian\nready");
    expect(cli(app, "run", "--distro", "bogus", ...inspect).code).toBe(2);
    for (const size of ["0MiB", "8GiB", "256MB", "128.5MiB"]) {
      expect(cli(app, "run", "--memory", size, "--", "true").code).toBe(2);
    }
    const mem = cli(
      app,
      "run",
      "--profile",
      "deps",
      "--memory",
      "256MiB",
      "--",
      "cat",
      "/proc/meminfo",
    );
    expect(mem.code).toBe(0);
    const totalKiB = Number(mem.stdout.match(/MemTotal:\s+(\d+)/)?.[1]);
    expect(totalKiB).toBeGreaterThan(128 * 1024);
    expect(totalKiB).toBeLessThanOrEqual(256 * 1024);
    const opened = cli(app, "session", "open", "--profile", "deps");
    expect(opened.code).toBe(0);
    id = opened.stdout.split("\t")[0];
    expect(cli(app, "session", "open", "--profile", "deps").stdout).toBe(
      opened.stdout,
    );
    expect(cli(app, "session", "open", "--memory", "256MiB").stderr).toContain(
      "change --memory",
    );
    expect(cli(app, "session", "open", "--profile", "other").code).not.toBe(0);
    await writeFile(
      config,
      JSON.stringify({ profiles: { deps: { cpus: 1, network: "full" } } }),
    );
    expect(cli(app, "session", "open", "--profile", "deps").code).not.toBe(0);
    expect(cli(app, "session", "open", "--distro", "debian").stderr).toContain(
      "different distro",
    );
    expect(
      cli(
        app,
        "session",
        "exec",
        "--",
        "sh",
        "-ec",
        '. /etc/os-release; echo "$ID"; cat app/marker',
      ).stdout,
    ).toBe("alpine\nready");
    await writeFile(config, "{broken");
    expect(cli(app, "session", "open").stdout).toBe(opened.stdout);
    expect(cli(app, "session", "exec", "--", "nproc").stdout).toBe("2\n");
    const sessions = JSON.parse(
      cli(app, "session", "list", "--json").stdout,
    ) as { id: string }[];
    expect(sessions.find((s) => s.id === id)).toMatchObject({
      profile: "deps",
      memoryMiB: 512,
      distro: "alpine",
      cpus: 2,
      network: { mode: "allow", allow: [{ host: "192.0.2.1", port: 443 }] },
    });
    expect(cli(app, "run", "--", "nproc").stdout).toBe("1\n");
  } finally {
    if (id) cli(tmpdir(), "session", "close", id);
    await rm(root, { recursive: true, force: true });
  }
}, 130_000);

test("profile discovery from a nested directory reports validated boot settings", async () => {
  const root = await mkdtemp(join(tmpdir(), "uncontainer-discovery-"));
  try {
    expect(Bun.spawnSync(["git", "init", "-q"], { cwd: root }).exitCode).toBe(
      0,
    );
    const subdir = join(root, "app");
    await mkdir(subdir);
    const list = () => cli(subdir, "profile", "list", "--json");
    expect(list()).toEqual({ code: 0, stdout: "[]\n", stderr: "" });
    const path = join(root, "uncontainer.json");
    await writeFile(
      path,
      JSON.stringify({
        profiles: {
          minimal: {},
          full: { distro: "alpine", cpus: 3, memory: "1GiB", network: "full" },
          allow: { allow: ["Wheel.Example:0443", "wheel.example:443"] },
        },
      }),
    );
    const result = list();
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual([
      {
        name: "allow",
        distro: "debian",
        cpus: 1,
        network: {
          mode: "allow",
          allow: [{ host: "wheel.example", port: 443 }],
        },
      },
      {
        distro: "alpine",
        name: "full",
        memoryMiB: 1024,
        cpus: 3,
        network: { mode: "full", allow: [] },
      },
      {
        distro: "debian",
        name: "minimal",
        cpus: 1,
        network: { mode: "none", allow: [] },
      },
    ]);
    await writeFile(path, '{"profiles":{"bad":{"cpus":0}}}');
    expect(list()).toMatchObject({
      code: 1,
      stdout: "",
      stderr: expect.stringContaining('Profile "bad"'),
    });
    await writeFile(path, '{"profiles":{"bad":{"distro":"unknown"}}}');
    expect(list().stderr).toContain("distro must be");
    await writeFile(path, "{broken");
    expect(list().code).toBe(1);
    await writeFile(path, '{"profiles":{}}');
    expect(list().stdout).toBe("[]\n");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("only opted-in worktrees of the same repo and distro reuse a named cache", async () => {
  const dir = await mkdtemp(join(tmpdir(), "uncontainer-cache-"));
  const first = join(dir, "first");
  const second = join(dir, "second");
  const config = JSON.stringify({
    profiles: { deps: { caches: ["tool"] }, bad: { caches: ["../outside"] } },
  });
  const env = {
    ...process.env,
    XDG_CACHE_HOME: join(dir, "cache"),
    UNKERNEL_CACHE_DIR:
      process.env.UNKERNEL_CACHE_DIR ||
      join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "unkernel"),
  };
  function run(cwd: string, ...args: string[]) {
    return Bun.spawnSync([process.execPath, entrypoint, ...args], {
      cwd,
      env,
      timeout: 120_000,
    }).exitCode;
  }
  function git(...args: string[]) {
    expect(Bun.spawnSync(["git", ...args], { cwd: first }).exitCode).toBe(0);
  }
  const deps = ["run", "--profile", "deps", "--", "sh", "-ec"];
  try {
    await mkdir(first);
    git("init", "-q");
    await writeFile(join(first, "uncontainer.json"), config);
    git("add", "uncontainer.json");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.org",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "Fixture",
    );
    git("worktree", "add", "--detach", second, "HEAD");
    expect(run(first, "run", "--profile", "bad", "--", "true")).toBe(1);
    expect(
      run(first, ...deps, "echo good > ~/.cache/tool/item; touch private"),
    ).toBe(0);
    expect(run(first, ...deps, "echo bad > ~/.cache/tool/item; exit 9")).toBe(
      9,
    );
    expect(
      run(
        second,
        ...deps,
        'test "$(cat ~/.cache/tool/item)" = good && test ! -e private',
      ),
    ).toBe(0);
    expect(
      run(
        second,
        "run",
        "--",
        "test",
        "!",
        "-e",
        "/home/user/.cache/tool/item",
      ),
    ).toBe(0);
    expect(
      run(
        second,
        "run",
        "--distro",
        "alpine",
        ...deps.slice(1),
        "test ! -e ~/.cache/tool/item",
      ),
    ).toBe(0);
    const other = join(dir, "other");
    await mkdir(other);
    await writeFile(join(other, "uncontainer.json"), config);
    expect(
      run(
        other,
        ...deps,
        "test ! -e ~/.cache/tool/item; touch ~/.cache/tool/other",
      ),
    ).toBe(0);
    expect(run(second, "cache", "clean")).toBe(0);
    expect(run(first, ...deps, "test ! -e ~/.cache/tool/item")).toBe(0);
    expect(run(other, ...deps, "test -f ~/.cache/tool/other")).toBe(0);
    expect(run(other, "cache", "clean")).toBe(0);
    expect(run(other, "cache", "clean")).toBe(0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 130_000);

test("automatic publication survives reopen and reserves the host port until close", async () => {
  const root = await mkdtemp(join(tmpdir(), "uncontainer-ports-"));
  const other = await mkdtemp(join(tmpdir(), "uncontainer-ports-"));
  try {
    const opened = cli(root, "session", "open", "--publish", "8080");
    expect(opened.code).toBe(0);
    const port = Number(
      opened.stderr.match(/127\.0\.0\.1:(\d+) -> guest:8080/)?.[1],
    );
    expect(port).toBeGreaterThan(0);
    expect(cli(root, "session", "open", "--publish", "8080")).toEqual(opened);
    const rows = JSON.parse(cli(root, "session", "list", "--json").stdout);
    expect(
      rows.find((row: { id: string }) => opened.stdout.startsWith(row.id))
        .forwards,
    ).toEqual([{ host: port, guest: 8080 }]);
    const fixed = port + ":8080";
    expect(cli(other, "session", "open", "--publish", fixed).code).toBe(1);
    expect(cli(root, "session", "close").code).toBe(0);
    expect(cli(other, "session", "open", "--forward", fixed).code).toBe(0);
  } finally {
    for (const dir of [root, other]) {
      cli(dir, "session", "close");
      await rm(dir, { recursive: true, force: true });
    }
  }
}, 120_000);
