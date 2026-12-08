import { expect, test } from "bun:test";
import { defaultDockerRevision } from "../src/variant.js";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { fetchDistro } from "unkernel/node";
import kernel from "unkernel/package.json";

test("the foreground CLI prepares an optional distro and reuses an open session offline", async () => {
  // The image workflow tests Docker itself. A stock image exercises the CLI's
  // download, boot, profile, cache and worker paths without a published release.
  const base = Bun.file(await fetchDistro("debian"));
  const manifest = {
    variant: "debian:docker",
    version: defaultDockerRevision,
    unkernelVersion: kernel.version,
    file: "debian-docker.erofs",
    size: base.size,
    sha256: createHash("sha256")
      .update(await base.bytes())
      .digest("hex"),
    dockerVersion: "test",
    composeVersion: "test",
  };
  let downloads = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      switch (new URL(request.url).pathname) {
        case "/debian-docker.json":
          return Response.json(manifest);
        case "/debian-docker.erofs":
          downloads++;
          return new Response(base);
        default:
          return new Response(null, { status: 404 });
      }
    },
  });
  const dir = await mkdtemp(join(tmpdir(), "uncontainer-docker-session-"));
  const root = join(dir, "project");
  const cache = join(dir, "cache");
  async function cli(...args: string[]) {
    const proc = Bun.spawn(
      [process.execPath, join(import.meta.dir, "../src/cli.ts"), ...args],
      {
        cwd: root,
        env: {
          ...process.env,
          XDG_CACHE_HOME: cache,
          UNKERNEL_CACHE_DIR:
            process.env.UNKERNEL_CACHE_DIR ||
            join(
              process.env.XDG_CACHE_HOME || join(homedir(), ".cache"),
              "unkernel",
            ),
          UNCONTAINER_IMAGE_RELEASE_URL: server.url.href,
        },
        stdin: "ignore",
        stderr: "pipe",
        stdout: "pipe",
      },
    );
    const [code, stdout, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    return { code, stdout, stderr };
  }
  let sessionId = "";
  try {
    await mkdir(root);
    await writeFile(
      join(root, "uncontainer.json"),
      JSON.stringify({
        profiles: { dev: { distro: "debian:docker", caches: ["tool"] } },
      }),
    );
    expect(
      JSON.parse((await cli("profile", "list", "--json")).stdout)[0].distro,
    ).toBe("debian:docker");
    const cold = await cli("session", "open", "--profile", "dev");
    expect(cold.code).toBe(1);
    expect(cold.stderr).toContain("--yes");
    expect(downloads).toBe(0);
    const run = await cli(
      "run",
      "--profile",
      "dev",
      "--yes",
      "--",
      "sh",
      "-ec",
      "echo warm > ~/.cache/tool/marker",
    );
    expect(run.code).toBe(0);
    expect(downloads).toBe(1);
    await server.stop(true);
    const plain = await cli(
      "run",
      "--profile",
      "dev",
      "--distro",
      "debian",
      "--",
      "test",
      "!",
      "-e",
      "/home/user/.cache/tool/marker",
    );
    expect(plain.code).toBe(0);
    const opened = await cli("session", "open", "--profile", "dev");
    expect(opened.code).toBe(0);
    sessionId = opened.stdout.split("\t")[0];
    const listed = JSON.parse((await cli("session", "list", "--json")).stdout);
    expect(
      listed.find((s: { id: string }) => s.id === sessionId),
    ).toMatchObject({
      distro: "debian:docker",
      profile: "dev",
      network: { mode: "none", allow: [] },
    });
    expect(
      (
        await cli(
          "session",
          "exec",
          "--",
          "cat",
          "/home/user/.cache/tool/marker",
        )
      ).stdout,
    ).toBe("warm\n");
    await rm(join(cache, "uncontainer", "images"), { recursive: true });
    expect((await cli("session", "open", "--profile", "dev")).stdout).toBe(
      opened.stdout,
    );
    const stats = JSON.parse((await cli("cache", "stats", "--json")).stdout);
    expect(
      stats.snapshots.map((s: { distro: string }) => s.distro).sort(),
    ).toEqual(["debian", "debian:docker"]);
    expect((await cli("cache", "clean")).code).toBe(0);
    expect(
      JSON.parse((await cli("cache", "stats", "--json")).stdout).snapshots,
    ).toHaveLength(0);
  } finally {
    if (sessionId) await cli("session", "close", sessionId);
    await server.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
}, 130_000);
