#!/usr/bin/env bun
import { openWorktree } from "./worktree.js";

import { endpoint, type NetworkPolicy } from "./network.js";

import {
  listProfiles,
  loadProfile,
  validCpus,
  validDistro,
  type Distro,
} from "./project.js";

const usage = `Usage:
  uncontainer run [--profile NAME] [--distro debian|alpine] [--cpus N] [--network none|full | --allow HOST:PORT ...] [--forward HOST:GUEST] -- <command> [args...]
  uncontainer session open [--profile NAME] [--distro debian|alpine] [--cpus N] [--network none|full | --allow HOST:PORT ...] [--forward HOST:GUEST]
  uncontainer session sync
  uncontainer session exec -- <command> [args...]
  uncontainer profile list --json
  uncontainer cache clean
  uncontainer session list [--json]
  uncontainer session close [id]
  uncontainer session prune [--dry-run]`;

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
  if (action === "cache") {
    if (tokens.length !== 1 || tokens[0] !== "clean") {
      console.error("Usage: uncontainer cache clean");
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
  let network: NetworkPolicy | undefined;
  let caches: string[] | undefined;
  let profile: string | undefined;
  let distro: Distro | undefined;
  let cpus: number | undefined;
  while (
    (action === "run" || operation === "open") &&
    [
      "--distro",
      "--profile",
      "--forward",
      "--cpus",
      "--network",
      "--allow",
    ].includes(tokens[0])
  ) {
    const flag = tokens.shift();
    if (flag === "--distro") {
      const value = tokens.shift();
      if (distro !== undefined || !validDistro(value)) {
        console.error("--distro expects one value: debian or alpine");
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
      !/^\d{1,5}:\d{1,5}$/.test(spec) ||
      ports.some((port) => port < 1 || port > 65535)
    ) {
      console.error(
        "--forward expects HOST:GUEST with both ports between 1 and 65535",
      );
      return 2;
    }
    forwards.push({ host: ports[0], guest: ports[1] });
  }
  if (profile !== undefined) {
    const defaults = await loadProfile(profile);
    caches = defaults.caches;
    distro ??= defaults.distro;
    cpus ??= defaults.cpus;
    network ??= defaults.network;
  }
  if (Array.isArray(network)) network.sort();
  if (action === "session") {
    const { session } = await import("./sessions.js");
    return session(operation ?? "", tokens, {
      caches,
      forwards,
      cpus,
      network,
      profile,
      distro,
    });
  }
  const [separator, command, ...args] = tokens;
  if (action !== "run" || separator !== "--" || !command) {
    console.error(usage);
    return 2;
  }
  const worktree = await openWorktree({
    caches,
    forwards,
    cpus,
    network,
    distro,
  });
  try {
    return await worktree.run(command, args);
  } finally {
    await worktree.close();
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
