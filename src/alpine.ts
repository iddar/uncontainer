import { createHash, randomUUID } from "node:crypto";
import { link, rm } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createKernel } from "unkernel/node";
import packages from "../release/images/alpine/packages.json";
import recipe from "../release/images/alpine/build.sh" with { type: "text" };

// Keep the upstream image immutable. The recipe and package pins identify the
// derived image so two CLI versions can share the same unkernel download.
const revision = createHash("sha256")
  .update(JSON.stringify(packages))
  .update(recipe)
  .digest("hex")
  .slice(0, 16);
export async function alpineImage(base: string, kernel?: Uint8Array) {
  const image = join(dirname(base), "alpine-zstd-" + revision + ".erofs");
  if (
    createHash("sha256")
      .update(await Bun.file(base).bytes())
      .digest("hex") !== packages.baseSHA256
  )
    return base;
  if (await Bun.file(image).exists()) return image;
  const inputs = await Promise.all(
    (["builder", "guest"] as const).flatMap((group) =>
      packages[group].map(async (pkg) => {
        const response = await fetch(pkg.url, {
          signal: AbortSignal.timeout(15000),
        }).catch(() => undefined);
        if (!response?.ok) {
          await response?.body?.cancel();
          return;
        }
        const data = await response.bytes();
        if (createHash("sha256").update(data).digest("hex") !== pkg.sha256)
          throw new Error("Alpine package checksum mismatch: " + pkg.url);
        return {
          path: group + "/" + new URL(pkg.url).pathname.split("/").at(-1),
          data,
        };
      }),
    ),
  );
  if (inputs.some((input) => !input)) {
    console.error(
      "Alpine image packages are unavailable. Using the cached base image and host-side cache decoding.",
    );
    return base;
  }
  const vm = await createKernel({ distro: base, kernel, memoryMiB: 512 });
  const tmp = image + "." + randomUUID() + ".tmp";
  async function put(path: string, data: Uint8Array<ArrayBuffer>) {
    const child = await vm.spawn(
      "sh",
      [
        "-ec",
        'mkdir -p "$(dirname "$1")"; cat > "$1"',
        "stage",
        "/tmp/recipe/" + path,
      ],
      { user: "root", pty: false },
    );
    const [end, err] = await Promise.all([
      child.ended,
      new Response(child.stderr).text(),
      new Response(child.stdout).arrayBuffer(),
      new Blob([data]).stream().pipeTo(child.stdin),
    ]);
    if (end.type !== "exit" || end.code)
      throw new Error("Could not stage Alpine image input: " + err);
  }
  try {
    for (const input of inputs) if (input) await put(input.path, input.data);
    const child = await vm.spawn("sh", ["-ec", recipe], {
      user: "root",
      pty: false,
    });
    await child.stdin.close();
    const [end, err] = await Promise.all([
      child.ended,
      new Response(child.stderr).text(),
      pipeline(
        child.stdout,
        createWriteStream(tmp, { flags: "wx", mode: 0o600 }),
      ),
    ]);
    if (end.type !== "exit" || end.code)
      throw new Error("Could not build Alpine with zstd: " + err);
    // Another first boot may have completed the same recipe while we built.
    try {
      await link(tmp, image);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    return image;
  } finally {
    await vm.stop();
    await rm(tmp, { force: true });
  }
}
