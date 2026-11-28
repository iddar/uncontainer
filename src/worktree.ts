import { createServer, type Server, type Socket } from "node:net";
import unkernelPackage from "unkernel/package.json";
import { once } from "node:events";
import { pipeline } from "node:stream/promises";
import { Writable } from "node:stream";
import { createKernel, fetchDistro, type Subprocess } from "unkernel/node";

export type Forward = { host: number; guest: number };
type Kernel = Awaited<ReturnType<typeof createKernel>>;
type RunOptions = {
  stdout?: Writable;
  stderr?: Writable;
  signal?: AbortSignal;
};

async function relay(
  child: Subprocess,
  stdout: Writable = process.stdout,
  stderr: Writable = process.stderr,
) {
  const [end] = await Promise.all([
    child.ended,
    child.stdout.pipeTo(Writable.toWeb(stdout), { preventClose: true }),
    child.stderr.pipeTo(Writable.toWeb(stderr), { preventClose: true }),
  ]);
  if (end.type === "exit") return end.code;
  if (end.type === "signal") return 128 + end.signal;
  throw new Error("Lost the connection to the guest process");
}

async function copyWorkspace(vm: Kernel) {
  const dir = await vm.exec(
    "install",
    ["-d", "-o", "user", "-g", "user", "/work"],
    { user: "root" },
  );
  if (dir.exitCode !== 0)
    throw new Error(dir.stderr || "Could not create /work in the guest");

  const unpack = await vm.spawn(
    "tar",
    ["--warning=no-unknown-keyword", "-xf", "-"],
    { cwd: "/work", pty: false },
  );
  const archive = Bun.spawn(["tar", "-cf", "-", "."], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
    stdout: "pipe",
    stderr: "inherit",
  });
  try {
    const [packCode, unpackCode] = await Promise.all([
      archive.exited,
      relay(unpack),
      archive.stdout.pipeTo(unpack.stdin),
    ]);
    if (packCode || unpackCode)
      throw new Error("Could not copy the workspace to /work");
  } finally {
    if (archive.exitCode === null) archive.kill();
  }
}

async function bridge(vm: Kernel, socket: Socket, port: number) {
  let peer;
  try {
    peer = await vm.connect(port);
    if (socket.destroyed) return;
    await Promise.all([
      pipeline(socket, peer.writable),
      pipeline(peer.readable, socket),
    ]);
  } catch {
    socket.destroy();
  } finally {
    if (peer) await peer.close().catch(() => {});
  }
}

async function bootDebian() {
  if (!Bun.isStandaloneExecutable) {
    return createKernel({ distro: await fetchDistro("debian") });
  }
  const kernel = Bun.embeddedFiles.find(
    (file) => "name" in file && file.name === "unkernel.wasm",
  );
  if (!kernel)
    throw new Error("The executable is missing its embedded unkernel.wasm");
  const releaseUrl =
    process.env.UNKERNEL_RELEASE_URL ??
    `https://github.com/pithings/unkernel/releases/download/v${unkernelPackage.version}/`;
  const distro = await fetchDistro("debian", { releaseUrl });
  return createKernel({ distro, kernel: await kernel.bytes() });
}

export async function openWorktree({
  forwards = [],
}: { forwards?: Forward[] } = {}) {
  const vm = await bootDebian();
  const servers: Server[] = [];
  const sockets = new Set<Socket>();
  async function close() {
    const stopped = servers.map(
      (server) => new Promise((resolve) => server.close(resolve)),
    );
    for (const socket of sockets) socket.destroy();
    await Promise.all([...stopped, vm.stop()]);
  }
  try {
    await copyWorkspace(vm);
    for (const { host, guest } of forwards) {
      const server = createServer({ allowHalfOpen: true }, (socket) => {
        sockets.add(socket);
        socket.once("close", () => sockets.delete(socket));
        socket.on("error", () => socket.destroy());
        void bridge(vm, socket, guest);
      });
      server.listen(host, "127.0.0.1");
      await once(server, "listening");
      servers.push(server);
    }
    return {
      async run(
        command: string,
        args: string[] = [],
        { stdout, stderr, signal }: RunOptions = {},
      ) {
        const child = await vm.spawn(command, args, {
          cwd: "/work",
          pty: false,
        });
        await child.stdin.close();
        const cancel = () => child.kill("SIGKILL");
        signal?.addEventListener("abort", cancel, { once: true });
        try {
          if (signal?.aborted) cancel();
          return await relay(child, stdout, stderr);
        } finally {
          signal?.removeEventListener("abort", cancel);
        }
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
