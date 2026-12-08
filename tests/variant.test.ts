import { expect, test } from "bun:test";
import { defaultDockerRevision } from "../src/variant.js";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import kernel from "unkernel/package.json";

const modulePath = JSON.stringify(join(import.meta.dir, "../src/variant.ts"));
const fetchImage = `import { ensureDockerImage } from ${modulePath}; console.log(await ensureDockerImage(process.env.TRIAL_YES === '1'))`;

// Give the child a real TTY and wait for the prompt before answering.
const tty = `
import errno, os, pty, select, subprocess, sys, time
master, slave = pty.openpty()
p = subprocess.Popen(sys.argv[2:], stdin=slave, stdout=slave, stderr=slave)
os.close(slave)
data = b""
try:
    deadline = time.monotonic() + 10
    while b"[Y/n]" not in data:
        if p.poll() is not None or time.monotonic() >= deadline:
            raise RuntimeError("Missing prompt: " + repr(data))
        if select.select([master], [], [], 0.5)[0]:
            data += os.read(master, 8192)
    os.write(master, sys.argv[1].encode() + b"\\n")
    # Drain the terminal until exit; an unhandled Bun error can exceed its buffer.
    deadline = time.monotonic() + 10
    while p.poll() is None:
        if time.monotonic() >= deadline:
            raise RuntimeError("Child stayed alive after answering: " + repr(data[-2000:]))
        if select.select([master], [], [], 0.2)[0]:
            try:
                data += os.read(master, 8192)
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
    sys.stdout.buffer.write(data)
    sys.exit(p.returncode)
finally:
    if p.poll() is None:
        p.kill()
        p.wait()
    os.close(master)
`;

test("image consent, immutable cache and concurrent download verification", async () => {
  const cache = await mkdtemp(join(tmpdir(), "uncontainer-image-"));
  const bytes = Buffer.alloc(1024 * 1024, 42);
  const manifest = {
    variant: "debian:docker",
    version: defaultDockerRevision,
    unkernelVersion: kernel.version,
    file: "debian-docker.erofs",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    dockerVersion: "26.1.5",
    composeVersion: "2.26.1",
  };
  let corrupt = false;
  let downloads = 0;
  let requests = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      requests++;
      if (new URL(req.url).pathname === "/debian-docker.json")
        return Response.json(manifest);
      downloads++;
      await Bun.sleep(150);
      return new Response(corrupt ? Buffer.alloc(bytes.length) : bytes);
    },
  });
  function client(yes: boolean, answer?: string) {
    const cmd = [process.execPath, "--eval", fetchImage];
    return Bun.spawn(
      answer !== undefined ? ["python3", "-c", tty, answer, ...cmd] : cmd,
      {
        env: {
          ...process.env,
          UNCONTAINER_IMAGE_RELEASE_URL: server.url.href,
          XDG_CACHE_HOME: cache,
          TRIAL_YES: yes ? "1" : "",
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      },
    );
  }
  async function run(yes: boolean, answer?: string) {
    const p = client(yes, answer);
    const [code, out, err] = await Promise.all([
      p.exited,
      new Response(p.stdout).text(),
      new Response(p.stderr).text(),
    ]);
    return { code, out, err };
  }

  try {
    expect(await run(false)).toMatchObject({
      code: 1,
      err: expect.stringContaining("--yes"),
    });
    expect(requests).toBe(0);
    expect(await run(false, "n")).toMatchObject({
      code: 1,
      out: expect.stringContaining("1.0 MiB"),
    });
    expect(downloads).toBe(0);
    corrupt = true;
    expect(await run(true)).toMatchObject({
      code: 1,
      err: expect.stringContaining("SHA-256"),
    });
    corrupt = false;
    manifest.unkernelVersion = "incompatible";
    expect(await run(true)).toMatchObject({
      code: 1,
      err: expect.stringContaining("incompatible"),
    });
    expect(downloads).toBe(1);
    manifest.unkernelVersion = kernel.version;
    expect((await run(false, "")).code).toBe(0);
    const requestCount = requests;
    const warm = await run(false);
    expect(warm.code).toBe(0);
    expect(requests).toBe(requestCount);

    const path = warm.out.trim();
    await writeFile(path, Buffer.alloc(bytes.length));
    const results = await Promise.all(
      Array.from({ length: 4 }, () => run(true)),
    );
    for (const result of results) expect(result).toEqual(warm);
    expect(downloads).toBe(3);
    expect(await readFile(path)).toEqual(bytes);
  } finally {
    server.stop(true);
    await rm(cache, { recursive: true, force: true });
  }
}, 30_000);
