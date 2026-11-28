import { createServer, type Server, type Socket } from "node:net";
import unkernelPackage from "unkernel/package.json";
import { once } from "node:events";
import { pipeline } from "node:stream/promises";
import { Writable } from "node:stream";
import { createKernel, fetchDistro, type Subprocess } from "unkernel/node";

import { guestNetwork, type NetworkPolicy } from "./network.js";

import { defaultDistro, type Distro } from "./project.js";

import { projectCaches } from "./cache.js";

export type Forward = { host: number; guest: number };
export type BootOptions = {
  live?: boolean;
  profile?: string;
  caches?: string[];
  distro?: Distro;
  dockerImagePath?: string;
  forwards?: Forward[];
  cpus?: number;
  memoryMiB?: number;
  network?: NetworkPolicy;
};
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

async function copyWorkspace(vm: Kernel, distro: Distro) {
  const dir = await vm.exec(
    "install",
    ["-d", "-o", "user", "-g", "user", "/work"],
    { user: "root" },
  );
  if (dir.exitCode !== 0)
    throw new Error(dir.stderr || "Could not create /work in the guest");

  const unpack = await vm.spawn(
    "tar",
    distro !== "alpine"
      ? ["--warning=no-unknown-keyword", "-xf", "-"]
      : ["-xf", "-"],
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

async function bootGuest(
  image: Distro,
  cpus: number,
  policy: NetworkPolicy,
  memoryMiB?: number,
  dockerImagePath?: string,
) {
  const net = await guestNetwork(policy);
  const releaseUrl = Bun.isStandaloneExecutable
    ? (process.env.UNKERNEL_RELEASE_URL ??
      `https://github.com/pithings/unkernel/releases/download/v${unkernelPackage.version}/`)
    : undefined;
  let distro =
    image === "debian:docker"
      ? dockerImagePath
      : await fetchDistro(image, { releaseUrl });
  if (!distro) throw new Error("The debian:docker image has not been prepared");
  let kernel: Uint8Array | undefined;
  if (Bun.isStandaloneExecutable) {
    const embedded = Bun.embeddedFiles.find(
      (file) => "name" in file && file.name === "unkernel.wasm",
    );
    if (!embedded)
      throw new Error("The executable is missing its embedded unkernel.wasm");
    kernel = await embedded.bytes();
  }
  if (image === "alpine" && !process.env.UNKERNEL_RELEASE_URL) {
    const { alpineImage } = await import("./alpine.js");
    distro = await alpineImage(distro, kernel);
  }
  return createKernel({ net, cpus, memoryMiB, distro, kernel });
}

export async function openWorktree({
  live = false,
  caches = [],
  forwards = [],
  cpus = 1,
  memoryMiB,
  distro = defaultDistro,
  dockerImagePath,
  network = "none",
}: BootOptions = {}) {
  const { home } = await import("./https-routes.js");
  const { realpathSync, existsSync } = await import("node:fs");
  const cwd = realpathSync(".");
  if (
    existsSync(home) &&
    (cwd === "/" ||
      (realpathSync(home) + "/").startsWith(cwd + "/") ||
      (cwd + "/").startsWith(realpathSync(home) + "/"))
  )
    throw new Error(
      "The workspace contains the private HTTPS directory. Run from a project directory.",
    );
  const vm = await bootGuest(distro, cpus, network, memoryMiB, dockerImagePath);
  const servers: Server[] = [];
  const published: Forward[] = [];
  const sockets = new Set<Socket>();
  let httpsGuest:
    | Awaited<ReturnType<typeof import("./https-guest.js").prepareGuest>>
    | undefined;
  let stopWatching: (() => Promise<void>) | undefined;
  async function close() {
    await stopWatching?.();
    const stopped = servers.map(
      (server) => new Promise((resolve) => server.close(resolve)),
    );
    for (const socket of sockets) socket.destroy();
    await Promise.all([...stopped, vm.stop()]);
  }
  try {
    if (vm.stats().cpus !== cpus)
      throw new Error(`Guest could not boot with ${cpus} vCPUs`);
    if (memoryMiB !== undefined && memoryMiB !== vm.memoryMiB)
      throw new Error(`Guest could not boot with ${memoryMiB} MiB of RAM`);
    const watch = live && (await import("./worktree-watch.js")).watchWorktree;
    const snapshot = copyWorkspace(vm, distro);
    if (watch)
      stopWatching = watch(
        vm,
        snapshot.catch(() => {}),
      );
    await snapshot;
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
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Missing TCP listener address");
      published.push({ host: address.port, guest });
    }
    const cached = caches.length
      ? projectCaches(vm, distro, caches)
      : undefined;
    async function run(
      command: string,
      args: string[] = [],
      { stdout, stderr, signal }: RunOptions = {},
    ) {
      const child = httpsGuest
        ? await httpsGuest.spawn(command, args)
        : await vm.spawn(command, args, {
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
    }
    return {
      async attach(path: string, port: number) {
        const authenticated = await (
          await import("./https-guest.js")
        ).prepareGuest(vm, distro);
        httpsGuest = authenticated;
        const server = createServer({ allowHalfOpen: true }, (socket) => {
          sockets.add(socket);
          socket.once("close", () => sockets.delete(socket));
          socket.on("error", () => socket.destroy());
          void authenticated.bridge(socket, port).catch(() => socket.destroy());
        });
        server.listen(path);
        await once(server, "listening");
        servers.push(server);
      },
      forwards: published,
      memoryMiB: vm.memoryMiB,
      run: cached
        ? (...args: Parameters<typeof run>) => cached(() => run(...args))
        : run,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
