import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { describeNetwork, endpoint, type NetworkPolicy } from "./network.js";

import { parseSizeBytes } from "./size.js";

export function parseMemoryMiB(value: unknown) {
  const bytes = parseSizeBytes(value);
  if (bytes === undefined) return;
  const mib = bytes / 2 ** 20;
  if (Number.isInteger(mib) && mib >= 128 && mib <= 4096) return mib;
}
export const memoryRange = "a whole number of MiB from 128MiB to 4GiB";

export const distros = ["debian", "alpine", "debian:docker"] as const;
export type Distro = (typeof distros)[number];
export const defaultDistro: Distro = "debian";
export function validDistro(value: unknown): value is Distro {
  return distros.some((distro) => distro === value);
}

export function currentRoot() {
  const git = spawnSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
  });
  return realpathSync(git.status === 0 ? git.stdout.trimEnd() : process.cwd());
}

// The bundled SMP kernel is built with CONFIG_NR_CPUS=16.
export function validCpus(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 16
  );
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readProfiles(
  path: string,
  optional = false,
): Promise<Record<string, unknown>> {
  let config: unknown;
  try {
    config = await Bun.file(path).json();
  } catch (error) {
    if (
      optional &&
      error instanceof Error &&
      "code" in error &&
      error.code === "ENOENT"
    )
      return {};
    throw new Error(
      `Could not load ${path}: ${error instanceof Error ? error.message : error}`,
    );
  }
  if (
    object(config) &&
    config.profiles === undefined &&
    "cacheMaxSize" in config
  )
    return {};
  if (!object(config) || !object(config.profiles))
    throw new Error(`Expected a profiles object in ${path}`);
  return config.profiles;
}

export async function loadProfile(name: string) {
  const path = join(currentRoot(), "uncontainer.json");
  const profiles = await readProfiles(path);
  if (!Object.hasOwn(profiles, name))
    throw new Error(`Unknown profile "${name}" in ${path}`);
  return parseProfile(profiles[name], name, path);
}

export async function listProfiles() {
  const path = join(currentRoot(), "uncontainer.json");
  const profiles = await readProfiles(path, true);
  return Object.keys(profiles)
    .sort()
    .map((name) => {
      const { cpus, network, distro, caches, memoryMiB } = parseProfile(
        profiles[name],
        name,
        path,
      );
      return {
        name,
        cpus,
        distro,
        ...(memoryMiB !== undefined && { memoryMiB }),
        ...(caches.length && { caches }),
        network: describeNetwork(network),
      };
    });
}

function parseProfile(profile: unknown, name: string, path: string) {
  const label = `Profile "${name}" in ${path}`;
  if (!object(profile)) throw new Error(`${label} must be an object`);
  for (const key of Object.keys(profile)) {
    if (
      !["cpus", "network", "allow", "distro", "caches", "memory"].includes(key)
    )
      throw new Error(`${label}: unsupported setting "${key}"`);
  }
  const configured = profile.caches === undefined ? [] : profile.caches;
  if (
    !Array.isArray(configured) ||
    !configured.every(
      (name): name is string =>
        typeof name === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(name),
    )
  )
    throw new Error(
      `${label}: caches must be an array of cache directory names`,
    );
  const caches = [...new Set(configured)].sort();
  const distro = profile.distro === undefined ? defaultDistro : profile.distro;
  if (!validDistro(distro))
    throw new Error(`${label}: distro must be one of ${distros.join(", ")}`);
  const cpus = profile.cpus === undefined ? 1 : profile.cpus;
  if (!validCpus(cpus))
    throw new Error(`${label}: cpus must be an integer between 1 and 16`);
  let network: NetworkPolicy = "none";
  if (profile.network !== undefined) {
    if (profile.network !== "none" && profile.network !== "full")
      throw new Error(`${label}: network must be "none" or "full"`);
    network = profile.network;
  }
  if (profile.allow !== undefined) {
    if (
      profile.network !== undefined ||
      !Array.isArray(profile.allow) ||
      !profile.allow.length
    )
      throw new Error(
        `${label}: use either network or a non-empty allow array`,
      );
    network = [
      ...new Set(
        profile.allow.map((value) => {
          const rule = typeof value === "string" && endpoint(value);
          if (!rule)
            throw new Error(`${label}: allow entries must be HOST:PORT`);
          return rule;
        }),
      ),
    ].sort();
  }
  const memoryMiB = parseMemoryMiB(profile.memory);
  if (profile.memory !== undefined && memoryMiB === undefined)
    throw new Error(`${label}: memory must be ${memoryRange}`);
  return { cpus, network, distro, caches, memoryMiB };
}
