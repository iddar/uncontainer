import { createHash } from "node:crypto";
import { renameSync, statSync } from "node:fs";
import { chmod, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { defaultCacheDir, fetchDistro } from "unkernel/node";
import kernel from "unkernel/package.json";
import {
  activateDockerRevision,
  ensureDockerImage,
  installedDockerRevision,
  type ImageRevision,
} from "./variant.js";
import { version } from "./version.js";

const registry = "https://registry.uncontainer.dev/v1";
const releases = "https://github.com/iddar/uncontainer/releases/download/";
const cliTag = /^v\d+\.\d+\.\d+$/;
type Asset = { url: string; size: number; sha256: string };
type Cli = {
  version: string;
  unkernelVersion: string;
  targets: Record<string, Asset>;
};
type Step = { name: string; size: number; prepare?(): Promise<void> };

async function response(url: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`GET ${url}: HTTP ${r.status}`);
  return r;
}

function validAsset(asset: Asset, url: string) {
  return (
    asset &&
    asset.url === url &&
    Number.isSafeInteger(asset.size) &&
    asset.size > 0 &&
    /^[0-9a-f]{64}$/.test(asset.sha256)
  );
}

function distroLocation(k: string) {
  const base =
    process.env.UNKERNEL_RELEASE_URL ||
    `https://github.com/pithings/unkernel/releases/download/v${k}/`;
  const url = base.replace(/\/*$/, "/");
  // unKernel keys explicit release URLs by their hash, including in packaged builds.
  const explicit =
    Bun.isStandaloneExecutable || !!process.env.UNKERNEL_RELEASE_URL;
  const key = explicit
    ? "url-" + createHash("sha256").update(url).digest("hex").slice(0, 12)
    : "v" + k;
  return {
    url,
    dir: join(defaultCacheDir(), key),
    releaseUrl: explicit ? url : undefined,
  };
}

async function hasDistro(name: string, k: string) {
  const { dir } = distroLocation(k);
  return (
    (await Bun.file(join(dir, name + ".erofs")).exists()) ||
    (await Bun.file(join(dir, name + ".ext4")).exists())
  );
}

async function stageCli(asset: Asset, target: string, dir: string) {
  const archive = join(dir, "release.tar.gz");
  await Bun.write(archive, await response(asset.url));
  const file = Bun.file(archive);
  const hash = createHash("sha256");
  for await (const chunk of file.stream()) hash.update(chunk);
  if (file.size !== asset.size || hash.digest("hex") !== asset.sha256)
    throw new Error("CLI archive failed its size or SHA-256 check.");
  const binary = join(dir, "uncontainer");
  const child = Bun.spawn(
    ["tar", "-xzOf", archive, "uncontainer-" + target + "/uncontainer"],
    { stdout: Bun.file(binary), stderr: "inherit" },
  );
  if ((await child.exited) !== 0)
    throw new Error("Could not extract CLI executable.");
  await chmod(binary, 0o755);
  if (Bun.spawnSync([binary, "--help"], { stdout: "ignore" }).exitCode !== 0)
    throw new Error("Staged CLI failed its startup check.");
}

export async function update(args: string[]) {
  const scope = args[0] === "image" || args[0] === "cli" ? args.shift() : "all";
  const name = scope === "image" ? args.shift() : undefined;
  let to: string | undefined;
  let check = false,
    yes = false;
  while (args.length) {
    const flag = args.shift();
    if (flag === "--check" && !check) check = true;
    else if (flag === "--yes" && !yes) yes = true;
    else if (flag === "--to" && !to && args[0] && !args[0].startsWith("-"))
      to = args.shift();
    else
      throw new Error(
        "Unknown or incomplete update option. See uncontainer update --help.",
      );
  }
  if (
    scope === "image" &&
    !["debian", "alpine", "debian:docker"].includes(name ?? "")
  )
    throw new Error("Choose debian, alpine or debian:docker.");
  if (
    to &&
    !(scope === "cli" && cliTag.test(to)) &&
    !(name === "debian:docker" && /^v[1-9]\d*$/.test(to))
  )
    throw new Error("--to expects a CLI tag or a debian:docker revision (vN).");

  const steps: Step[] = [];
  const unchanged: string[] = [];
  let k = kernel.version;
  const target = process.platform + "-" + process.arch;
  let install: Asset | undefined;
  let docker: ImageRevision | undefined;
  if (scope !== "image") {
    const cli: Cli = await (
      await response(registry + "/cli/" + (to ?? "stable") + ".json")
    ).json();
    if (
      !cliTag.test(cli.version) ||
      (to && cli.version !== to) ||
      !/^[0-9][a-zA-Z0-9.-]*$/.test(cli.unkernelVersion)
    )
      throw new Error("Invalid registry CLI metadata.");
    if (
      cli.version !== version &&
      (to ||
        !cliTag.test(version) ||
        Bun.semver.order(cli.version, version) > 0)
    ) {
      install = cli.targets[target];
      if (
        !validAsset(
          install,
          releases + cli.version + "/uncontainer-" + target + ".tar.gz",
        )
      )
        throw new Error("Missing or invalid CLI archive for " + target);
      k = cli.unkernelVersion;
      steps.push({
        name: `CLI ${version} → ${cli.version}`,
        size: install.size,
      });
    } else {
      unchanged.push(`CLI ${version} (registry ${cli.version})`);
    }
  }
  if (scope !== "cli") {
    if (
      name === "debian:docker" ||
      (!name && (await installedDockerRevision(kernel.version)))
    ) {
      const entries: (ImageRevision & Asset)[] = await (
        await response(registry + "/images/debian-docker.json")
      ).json();
      const item = entries.find(
        (e) => e.unkernelVersion === k && (!to || to === "v" + e.version),
      );
      if (
        !item ||
        !/^[1-9]\d*$/.test(item.version) ||
        !validAsset(
          item,
          releases +
            "image-debian-docker-v" +
            item.version +
            "/debian-docker.erofs",
        )
      )
        throw new Error(
          "No valid compatible debian:docker revision for unKernel " + k,
        );
      const installed = await installedDockerRevision(k);
      if (installed !== item.version) {
        docker = item;
        steps.push({
          name: `debian:docker ${installed ? "v" + installed : "(uncached)"} → v${item.version}`,
          size: item.size,
          prepare: async () => {
            await ensureDockerImage(true, item);
          },
        });
      } else unchanged.push("debian:docker v" + item.version);
    }
    for (const distro of ["debian", "alpine"]) {
      if (name ? name !== distro : !(await hasDistro(distro, kernel.version)))
        continue;
      if (await hasDistro(distro, k)) {
        unchanged.push(distro + " for unKernel " + k);
        continue;
      }
      const location = distroLocation(k);
      const index = await (
        await response(location.url + "distros.json")
      ).json();
      const entry = index.distros.find(
        (e: { name: string }) => e.name === distro,
      );
      if (!entry || !Number.isSafeInteger(entry.size) || entry.size <= 0)
        throw new Error("Missing distro metadata for " + distro);
      steps.push({
        name: distro + " for unKernel " + k,
        size: entry.size,
        prepare: async () => {
          await fetchDistro(distro, { releaseUrl: location.releaseUrl });
        },
      });
    }
  }
  if (check)
    for (const component of unchanged) console.log(component + " — installed");
  if (!steps.length) {
    console.log("Already up to date.");
    return 0;
  }
  for (const step of steps)
    console.log(`${step.name}  (${(step.size / 2 ** 20).toFixed(1)} MiB)`);
  console.log(
    `Total download: ${(steps.reduce((n, s) => n + s.size, 0) / 2 ** 20).toFixed(1)} MiB`,
  );
  if (check) return 0;
  if (install && !Bun.isStandaloneExecutable)
    throw new Error(
      "CLI self-update requires an installed standalone uncontainer executable.",
    );
  const binary = install ? await realpath(process.execPath) : undefined;
  const original = binary ? await stat(binary) : undefined;
  if (!yes) {
    if (!process.stdin.isTTY)
      throw new Error("Pass --yes to apply this update non-interactively.");
    const rl = createInterface({
      input: process.stdin,
      output: process.stderr,
    });
    try {
      if (!/^y(es)?$/i.test((await rl.question("Apply update? [y/N] ")).trim()))
        return 0;
    } finally {
      rl.close();
    }
  }
  let stage: string | undefined;
  try {
    if (install && binary) {
      stage = await mkdtemp(join(dirname(binary), ".uncontainer-update-"));
      await stageCli(install, target, stage);
    }
    for (const step of steps) await step.prepare?.();
    const installCli = () => {
      if (!stage || !binary || !original) return;
      if (statSync(binary).ino !== original.ino)
        throw new Error("CLI changed during update. Run update again.");
      renameSync(join(stage, "uncontainer"), binary);
    };
    if (docker) activateDockerRevision(docker, installCli);
    else installCli();
    console.log("Update complete.");
  } finally {
    if (stage) await rm(stage, { recursive: true, force: true });
  }
  return 0;
}
