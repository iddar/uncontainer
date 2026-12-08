import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, readSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import kernel from "unkernel/package.json";

export const defaultDockerRevision = "2";
const image = "debian-docker.erofs";
const manifestName = "debian-docker.json";
const images = join(
  process.env.XDG_CACHE_HOME || join(homedir(), ".cache"),
  "uncontainer",
  "images",
);

export type ImageRevision = {
  version: string;
  unkernelVersion: string;
  size: number;
  sha256: string;
};

function location(revision: string) {
  if (!/^[1-9]\d*$/.test(revision)) throw new Error("Invalid image revision");
  const tag = "image-debian-docker-v" + revision;
  const base = (
    process.env.UNCONTAINER_IMAGE_RELEASE_URL ||
    "https://github.com/iddar/uncontainer/releases/download/" + tag
  ).replace(/\/+$/, "");
  const origin = createHash("sha256").update(base).digest("hex").slice(0, 16);
  return { base, dir: join(images, tag, origin) };
}

async function selected(kernelVersion: string) {
  const path = join(images, "active.sqlite");
  if (!(await Bun.file(path).exists())) return defaultDockerRevision;
  const db = new Database(path, { readonly: true });
  try {
    db.exec("PRAGMA busy_timeout=5000");
    // A concurrent first update may still be creating the schema.
    if (
      !db
        .query(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='selected'",
        )
        .get()
    )
      return defaultDockerRevision;
    return (
      db
        .query<{ revision: string }, [string]>(
          "SELECT revision FROM selected WHERE kernel = ?",
        )
        .get(kernelVersion)?.revision ?? defaultDockerRevision
    );
  } finally {
    db.close();
  }
}

export async function installedDockerRevision(kernelVersion: string) {
  const revision = await selected(kernelVersion);
  const { dir } = location(revision);
  try {
    const manifest = JSON.parse(
      await readFile(join(dir, manifestName), "utf8"),
    );
    if (
      validManifest(manifest, revision, kernelVersion) &&
      (await stat(join(dir, image))).size === manifest.size
    )
      return revision;
  } catch (error) {
    if (
      !(error instanceof SyntaxError) &&
      (error as NodeJS.ErrnoException).code !== "ENOENT"
    )
      throw error;
  }
}

// Keep the image selection and executable switch in one short transaction.
// Images have already been verified and staged by the time this runs.
export function activateDockerRevision(
  revision: ImageRevision,
  installCli: () => void,
) {
  const db = new Database(join(images, "active.sqlite"), { create: true });
  try {
    db.exec("PRAGMA busy_timeout=5000");
    db.transaction(() => {
      db.exec(
        "CREATE TABLE IF NOT EXISTS selected (kernel TEXT PRIMARY KEY, revision TEXT NOT NULL)",
      );
      db.query(
        "INSERT OR REPLACE INTO selected (kernel, revision) VALUES (?, ?)",
      ).run(revision.unkernelVersion, revision.version);
      installCli();
    }).immediate();
  } finally {
    db.close();
  }
}

type Manifest = {
  variant: "debian:docker";
  version: string;
  unkernelVersion: string;
  file: string;
  size: number;
  sha256: string;
  dockerVersion: string;
  composeVersion: string;
};

function validManifest(
  value: unknown,
  revision: string,
  kernelVersion: string,
): value is Manifest {
  if (typeof value !== "object" || value === null) return false;
  const m = value as Partial<Manifest>;
  return (
    m.variant === "debian:docker" &&
    m.version === revision &&
    m.unkernelVersion === kernelVersion &&
    m.file === image &&
    typeof m.size === "number" &&
    Number.isSafeInteger(m.size) &&
    m.size > 0 &&
    typeof m.sha256 === "string" &&
    /^[0-9a-f]{64}$/.test(m.sha256) &&
    typeof m.dockerVersion === "string" &&
    typeof m.composeVersion === "string"
  );
}

async function cached(
  dir: string,
  revision: string,
  kernelVersion: string,
  expected?: ImageRevision,
) {
  try {
    const manifest: unknown = JSON.parse(
      await readFile(join(dir, manifestName), "utf8"),
    );
    if (
      !validManifest(manifest, revision, kernelVersion) ||
      (expected &&
        (manifest.sha256 !== expected.sha256 ||
          manifest.size !== expected.size))
    )
      return false;
    const path = join(dir, image);
    if ((await stat(path)).size !== manifest.size) return false;
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return hash.digest("hex") === manifest.sha256;
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code === "ENOENT" ||
      error instanceof SyntaxError
    )
      return false;
    throw error;
  }
}

function confirm(size: number, base: string) {
  const source = new URL(base).origin;
  process.stderr.write(
    `debian:docker needs to download a ${(size / 2 ** 20).toFixed(1)} MiB image from ${source}.\n` +
      "It will be cached on this machine and shared across worktrees.\n\nDownload now? [Y/n] ",
  );
  const input = Buffer.alloc(4096);
  for (;;) {
    const count = readSync(0, input, 0, input.length, null);
    if (!count) break;
    const choice = input.toString("utf8", 0, count).trim().toLowerCase();
    if (["", "y", "yes"].includes(choice)) return;
    if (["n", "no"].includes(choice)) break;
    process.stderr.write("Please enter y or n: ");
  }
  throw new Error("Image download cancelled.");
}

async function asset(base: string, name: string) {
  const url = base + "/" + name;
  const response = await fetch(url);
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Could not download ${url} (HTTP ${response.status}).`);
  }
  return response;
}

// SQLite releases this interprocess lock even if a downloader is killed.
async function lock(db: Database) {
  for (;;) {
    try {
      db.exec("BEGIN IMMEDIATE");
      return;
    } catch (error) {
      if ((error as { code?: string }).code !== "SQLITE_BUSY") throw error;
      await Bun.sleep(100);
    }
  }
}

export async function ensureDockerImage(
  yes = false,
  expected?: ImageRevision,
): Promise<string> {
  const kernelVersion = expected?.unkernelVersion ?? kernel.version;
  const revision = expected?.version ?? (await selected(kernelVersion));
  const { base, dir } = location(revision);
  const path = join(dir, image);
  if (await cached(dir, revision, kernelVersion, expected)) return path;

  if (!yes && (!process.stdin.isTTY || !process.stderr.isTTY))
    throw new Error(
      "debian:docker requires an image download. Run interactively or pass --yes to download it.",
    );

  const manifest: unknown = await (await asset(base, manifestName)).json();
  if (
    !validManifest(manifest, revision, kernelVersion) ||
    (expected &&
      (manifest.sha256 !== expected.sha256 || manifest.size !== expected.size))
  )
    throw new Error(
      `Invalid or incompatible debian:docker manifest (expected unKernel ${kernelVersion}).`,
    );
  if (!yes) confirm(manifest.size, base);

  await mkdir(dir, { recursive: true, mode: 0o700 });
  const db = new Database(join(dir, "download.sqlite"), { create: true });
  const tmp = path + ".part";
  const metadata = join(dir, manifestName);
  try {
    await lock(db);
    if (await cached(dir, revision, kernelVersion, expected)) return path;
    const response = await asset(base, image);
    if (!response.body)
      throw new Error("Image download returned an empty response.");
    const hash = createHash("sha256");
    let size = 0;
    try {
      await pipeline(
        response.body,
        new Transform({
          transform(chunk: Buffer, _, callback) {
            size += chunk.length;
            if (size > manifest.size)
              return callback(
                new Error("Image exceeds the size declared in its manifest."),
              );
            hash.update(chunk);
            callback(null, chunk);
          },
        }),
        createWriteStream(tmp, { mode: 0o600 }),
      );
      if (size !== manifest.size || hash.digest("hex") !== manifest.sha256)
        throw new Error("Image download failed its size or SHA-256 check.");
      await writeFile(metadata + ".part", JSON.stringify(manifest), {
        mode: 0o600,
      });
      await rename(tmp, path);
      await rename(metadata + ".part", metadata);
      return path;
    } finally {
      await rm(tmp, { force: true });
      await rm(metadata + ".part", { force: true });
    }
  } finally {
    db.close();
  }
}
