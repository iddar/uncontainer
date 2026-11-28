import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, readSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import kernel from "unkernel/package.json";

const tag = "image-debian-docker-v1";
const image = "debian-docker.erofs";
const manifestName = "debian-docker.json";
const upstream =
  "https://github.com/iddar/uncontainer/releases/download/" + tag;

type Manifest = {
  variant: "debian:docker";
  version: "1";
  unkernelVersion: string;
  file: string;
  size: number;
  sha256: string;
  dockerVersion: string;
  composeVersion: string;
};

function validManifest(value: unknown): value is Manifest {
  if (typeof value !== "object" || value === null) return false;
  const m = value as Partial<Manifest>;
  return (
    m.variant === "debian:docker" &&
    m.version === "1" &&
    m.unkernelVersion === kernel.version &&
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

async function cached(dir: string) {
  try {
    const manifest: unknown = JSON.parse(
      await readFile(join(dir, manifestName), "utf8"),
    );
    if (!validManifest(manifest)) return false;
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
  const source = base === upstream ? "GitHub Releases" : new URL(base).origin;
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

export async function ensureDockerImage(yes = false): Promise<string> {
  const base = (process.env.UNCONTAINER_IMAGE_RELEASE_URL || upstream).replace(
    /\/+$/,
    "",
  );
  const origin = createHash("sha256").update(base).digest("hex").slice(0, 16);
  const dir = join(
    process.env.XDG_CACHE_HOME || join(homedir(), ".cache"),
    "uncontainer",
    "images",
    tag,
    origin,
  );
  const path = join(dir, image);
  if (await cached(dir)) return path;

  if (!yes && (!process.stdin.isTTY || !process.stderr.isTTY))
    throw new Error(
      "debian:docker requires an image download. Run interactively or pass --yes to download it.",
    );

  const manifest: unknown = await (await asset(base, manifestName)).json();
  if (!validManifest(manifest))
    throw new Error(
      `Invalid or incompatible debian:docker manifest (expected unKernel ${kernel.version}).`,
    );
  if (!yes) confirm(manifest.size, base);

  await mkdir(dir, { recursive: true, mode: 0o700 });
  const db = new Database(join(dir, "download.sqlite"), { create: true });
  const tmp = path + ".part";
  const metadata = join(dir, manifestName);
  try {
    await lock(db);
    if (await cached(dir)) return path;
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
