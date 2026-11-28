#!/usr/bin/env bun
import { ensureDockerImage } from "./variant.js";
import { openWorktree } from "./worktree.js";

import { endpoint, type NetworkPolicy } from "./network.js";

import {
  listProfiles,
  loadProfile,
  validCpus,
  distros,
  parseMemoryMiB,
  memoryRange,
  validDistro,
  type Distro,
} from "./project.js";

const usage = `Usage:
  uncontainer run [--profile NAME] [--distro ${distros.join("|")}] [--yes] [--cpus N] [--memory SIZE] [--network none|full | --allow HOST:PORT ...] [--publish [HOST:]GUEST] -- <command> [args...]
  uncontainer https enable | disable | proxy [--port PORT]
  uncontainer run --https [NAME:]GUEST_PORT -- <command> [args...]
  uncontainer session open [--profile NAME] [--distro ${distros.join("|")}] [--yes] [--cpus N] [--memory SIZE] [--network none|full | --allow HOST:PORT ...] [--publish [HOST:]GUEST]
  uncontainer session exec -- <command> [args...]
  uncontainer profile list --json
  uncontainer cache stats [--json]
  uncontainer cache clean
  uncontainer session list [--json]
  uncontainer session close [id]
  uncontainer session prune [--dry-run]

  --publish [HOST:]GUEST (alias --forward) binds a loopback TCP port.
  Omit HOST to let the OS assign a free port.
  --yes approves downloading the optional debian:docker image.`;

async function main([action, ...tokens]: string[]) {
  if (action === "--help" || action === "-h") {
    console.log(usage);
    return 0;
  }
  if (action === "--session-worker" && Bun.isStandaloneExecutable) {
    const { runSessionWorker } = await import("./sessions.js");
    await runSessionWorker();
    return process.exitCode ?? 0;
  }
  if (action === "https")
    return (await import("./https.js")).httpsCommand(tokens);
  if (action === "cache") {
    if (
      tokens[0] === "stats" &&
      (tokens.length === 1 || (tokens.length === 2 && tokens[1] === "--json"))
    ) {
      const { projectCacheStats } = await import("./cache.js");
      const stats = projectCacheStats();
      if (tokens[1] === "--json") console.log(JSON.stringify(stats, null, 2));
      else
        console.log(
          `Retained: ${stats.retainedBytes} bytes in ${stats.snapshots.length} snapshot(s). Limit: ${stats.limitBytes === null ? "unlimited" : stats.limitBytes + " bytes"}.`,
        );
      return 0;
    }
    if (tokens.length !== 1 || tokens[0] !== "clean") {
      console.error("Usage: uncontainer cache clean | stats [--json]");
      return 2;
    }
    const { cleanProjectCaches } = await import("./cache.js");
    console.log(`Removed ${cleanProjectCaches()} project cache snapshot(s).`);
    return 0;
  }
  if (action === "profile") {
    if (tokens.length !== 2 || tokens[0] !== "list" || tokens[1] !== "--json") {
      console.error("Usage: uncontainer profile list --json");
      return 2;
    }
    console.log(JSON.stringify(await listProfiles(), null, 2));
    return 0;
  }
  const operation = action === "session" ? tokens.shift() : null;
  const forwards = [];
  let httpsRoute;
  let network: NetworkPolicy | undefined;
  let caches: string[] | undefined;
  let yes = false;
  let profile: string | undefined;
  let distro: Distro | undefined;
  let memoryMiB: number | undefined;
  let cpus: number | undefined;
  while (
    (action === "run" || operation === "open") &&
    [
      "--https",
      "--yes",
      "--distro",
      "--profile",
      "--forward",
      "--publish",
      "--cpus",
      "--memory",
      "--network",
      "--allow",
    ].includes(tokens[0])
  ) {
    const flag = tokens.shift();
    if (flag === "--https") {
      if (action !== "run" || httpsRoute)
        throw new Error("--https is supported once per run");
      const { parseRoute, home } = await import("./https-routes.js");
      if (!(await Bun.file(home + "/cert.pem").exists()))
        throw new Error("Enable local HTTPS first: uncontainer https enable");
      httpsRoute = parseRoute(tokens.shift() ?? "");
      continue;
    }
    if (flag === "--yes") {
      yes = true;
      continue;
    }
    if (flag === "--distro") {
      const value = tokens.shift();
      if (distro !== undefined || !validDistro(value)) {
        console.error(`--distro expects one value: ${distros.join(", ")}`);
        return 2;
      }
      distro = value;
      continue;
    }
    if (flag === "--profile") {
      const name = tokens.shift();
      if (profile !== undefined || !name?.trim() || name.startsWith("--")) {
        console.error("--profile expects one profile name");
        return 2;
      }
      profile = name;
      continue;
    }
    if (flag === "--network") {
      const mode = tokens.shift();
      if (network !== undefined || (mode !== "none" && mode !== "full")) {
        console.error(
          "Use --network none|full once, or repeat --allow HOST:PORT",
        );
        return 2;
      }
      network = mode;
      continue;
    }
    if (flag === "--allow") {
      const rule = endpoint(tokens.shift() ?? "");
      if (!rule || (network !== undefined && !Array.isArray(network))) {
        console.error(
          "--allow expects HOST:PORT and cannot be combined with --network",
        );
        return 2;
      }
      network ??= [];
      if (!network.includes(rule)) network.push(rule);
      continue;
    }
    if (flag === "--memory") {
      const mib = parseMemoryMiB(tokens.shift());
      if (memoryMiB !== undefined || mib === undefined) {
        console.error(`--memory expects ${memoryRange}, specified once`);
        return 2;
      }
      memoryMiB = mib;
      continue;
    }
    if (flag === "--cpus") {
      const value = tokens.shift() ?? "";
      if (
        cpus !== undefined ||
        !/^[1-9]\d*$/.test(value) ||
        !validCpus(Number(value))
      ) {
        console.error("--cpus expects one integer between 1 and 16");
        return 2;
      }
      cpus = Number(value);
      continue;
    }
    const spec = tokens.shift() ?? "";
    const ports = spec.split(":").map(Number);
    if (
      !/^(?:\d{1,5}:)?\d{1,5}$/.test(spec) ||
      ports.some((port) => port < 1 || port > 65535)
    ) {
      console.error(
        `${flag} expects [HOST:]GUEST with ports between 1 and 65535`,
      );
      return 2;
    }
    forwards.push({
      host: ports.length === 2 ? ports[0] : 0,
      guest: ports.at(-1)!,
    });
  }
  if (profile !== undefined) {
    const defaults = await loadProfile(profile);
    caches = defaults.caches;
    distro ??= defaults.distro;
    cpus ??= defaults.cpus;
    memoryMiB ??= defaults.memoryMiB;
    network ??= defaults.network;
  }
  if (Array.isArray(network)) network.sort();
  if (action === "session") {
    const { session } = await import("./sessions.js");
    return session(
      operation ?? "",
      tokens,
      {
        caches,
        forwards,
        cpus,
        memoryMiB,
        network,
        profile,
        distro,
      },
      yes,
    );
  }
  const [separator, command, ...args] = tokens;
  if (action !== "run" || separator !== "--" || !command) {
    console.error(usage);
    return 2;
  }
  const { instance, domain } = await import("./https-routes.js");
  const worktree = await openWorktree({
    live: Boolean(httpsRoute),
    caches,
    forwards,
    cpus,
    memoryMiB,
    network,
    distro,
    dockerImagePath:
      distro === "debian:docker" ? await ensureDockerImage(yes) : undefined,
  });
  let route: ReturnType<typeof instance> | undefined;
  try {
    if (httpsRoute) route = instance(httpsRoute);
    if (route && httpsRoute) {
      await worktree.attach(route.socket, httpsRoute.port);
      route.register();
      const ports = await (await import("./https-listener.js")).listeners();
      const port = ports.includes(443)
        ? 443
        : (ports[0] ?? (process.platform === "linux" ? 8443 : 443));
      if (!ports.length && process.platform === "linux")
        console.error(
          "Start the listener in another terminal: uncontainer https proxy",
        );
      console.error(
        `https://${httpsRoute.name}.${domain}${port === 443 ? "" : ":" + port}/`,
      );
    }
    for (const port of worktree.forwards)
      console.error(`127.0.0.1:${port.host} -> guest:${port.guest}`);
    return await worktree.run(command, args);
  } finally {
    try {
      route?.close();
    } finally {
      await worktree.close();
    }
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(
    "uncontainer:",
    error instanceof Error ? error.message : String(error),
  );
  process.exitCode = 1;
}
