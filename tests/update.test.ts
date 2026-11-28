import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import kernel from "unkernel/package.json";

test("registry checks, compatible image selection and failed update recovery", async () => {
  const dir = await mkdtemp(join(tmpdir(), "uncontainer-registry-"));
  const mock = join(dir, "registry.ts");
  try {
    await Bun.write(
      mock,
      `
      const kernel = ${JSON.stringify(kernel.version)};
      const base = "https://github.com/iddar/uncontainer/releases/download/image-debian-docker-v";
      const revision = process.env.REVISION;
      const bytes = "image-" + revision;
      const entry = {version: revision, unkernelVersion: kernel, size: bytes.length,
        url: base + revision + "/debian-docker.erofs", sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex")};
      globalThis.fetch = async (url) => {
        if (url === "https://registry.uncontainer.dev/v1/images/debian-docker.json")
          return Response.json([{...entry, version: "99", unkernelVersion: "other"}, entry]);
        if (process.env.CHECK) throw Error("unexpected download during check");
        if (url === base + revision + "/debian-docker.json")
          return Response.json({...entry, variant:"debian:docker", file:"debian-docker.erofs", dockerVersion:"27", composeVersion:"2"});
        if (url === entry.url) return new Response(process.env.CORRUPT ? "bad" : bytes);
        throw Error("unexpected URL " + url);
      };
    `,
    );
    function cli(revision: string, flag: string, corrupt = "") {
      return Bun.spawnSync(
        [
          process.execPath,
          "--preload",
          mock,
          join(import.meta.dir, "../src/cli.ts"),
          "update",
          "image",
          "debian:docker",
          flag,
        ],
        {
          env: {
            ...process.env,
            XDG_CACHE_HOME: dir,
            UNCONTAINER_IMAGE_RELEASE_URL: "",
            REVISION: revision,
            CORRUPT: corrupt,
            CHECK: flag === "--check" ? "1" : "",
          },
        },
      );
    }
    expect(cli("2", "--check").stdout.toString()).toContain("→ v2");
    const selected = Bun.file(join(dir, "uncontainer/images/active.sqlite"));
    expect(await selected.exists()).toBe(false);
    expect(cli("2", "--yes").exitCode).toBe(0);
    expect(cli("2", "--check").stdout.toString()).toContain(
      "Already up to date",
    );
    expect(cli("3", "--yes", "1").exitCode).toBe(1);
    expect(cli("2", "--check").stdout.toString()).toContain(
      "Already up to date",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
