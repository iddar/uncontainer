import { expect, test } from "bun:test";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";

const cli = join(import.meta.dir, "../src/cli.ts");
for (const distro of ["debian", "alpine"] as const) {
  test(`${distro} writes zstd, restores gzip and migrates only after success`, async () => {
    const root = await mkdtemp(join(tmpdir(), "uncontainer-codec-"));
    const cwd = join(root, "work");
    await mkdir(cwd);
    const env = {
      ...process.env,
      XDG_CACHE_HOME: join(root, "cache"),
      UNKERNEL_CACHE_DIR:
        process.env.UNKERNEL_CACHE_DIR ||
        join(
          process.env.XDG_CACHE_HOME || join(homedir(), ".cache"),
          "unkernel",
        ),
    };
    const invoke = (args: string[]) =>
      Bun.spawnSync([process.execPath, ...args], { cwd, env, timeout: 120000 });
    const run = (command: string) =>
      invoke([cli, "run", "--profile", "deps", "--", "sh", "-ec", command]);
    function ok(result: ReturnType<typeof invoke>) {
      if (result.exitCode !== 0)
        throw new Error(result.stderr.toString() || String(result.signalCode));
      return result.stdout.toString();
    }
    const proof =
      'cd "$HOME/.cache/npm"; test "$(sha256sum blob | cut -d " " -f 1)" = "$(cat sum)"; test -x blob; test "$(readlink link)" = blob; test -d empty';
    try {
      await writeFile(
        join(cwd, "uncontainer.json"),
        JSON.stringify({ profiles: { deps: { distro, caches: ["npm"] } } }),
      );
      ok(
        run(
          'command -v zstd; cd "$HOME/.cache/npm"; mkdir empty; dd if=/dev/urandom of=blob bs=64k count=4 2>/dev/null; chmod +x blob; ln -s blob link; sha256sum blob | cut -d " " -f 1 > sum',
        ),
      );
      const projects = join(env.XDG_CACHE_HOME, "uncontainer/projects");
      const [project] = await readdir(projects);
      const dir = join(projects, project, distro, "arm64");
      const zst = join(dir, "npm.tar.zst"),
        gz = join(dir, "npm.tar.gz");
      const frame = await Bun.file(zst).bytes();
      expect([...frame.slice(0, 4)]).toEqual([0x28, 0xb5, 0x2f, 0xfd]);
      ok(run(proof));
      const gzip = Bun.gzipSync(
        new Uint8Array(await Bun.zstdDecompress(frame)),
      );
      await Bun.write(gz, gzip);
      await rm(zst);
      expect(
        JSON.parse(ok(invoke([cli, "cache", "stats", "--json"]))).retainedBytes,
      ).toBe(gzip.byteLength);
      expect(run(proof + "; exit 9").exitCode).toBe(9);
      expect(await Bun.file(gz).exists()).toBe(true);
      expect(await Bun.file(zst).exists()).toBe(false);
      ok(run(proof));
      expect(await Bun.file(gz).exists()).toBe(false);
      if (distro === "alpine") {
        // Boot the original upstream image and use the same snapshot registry.
        const source = `
          import {createKernel,fetchDistro} from ${JSON.stringify(import.meta.resolve("unkernel/node"))};
          import {projectCaches} from ${JSON.stringify(join(import.meta.dir, "../src/cache.ts"))};
          const vm=await createKernel({distro:await fetchDistro("alpine")});
          try{
            if((await vm.exec("sh",["-c","command -v zstd"])).exitCode===0)throw Error("Expected the legacy image");
            const cached=projectCaches(vm,"alpine",["npm"]);
            await cached(async()=>{
              const check=await vm.exec("sh",["-ec",${JSON.stringify(proof)}]);
              if(check.exitCode)throw Error("Legacy restore failed");
              console.log("restored");return 0;
            });
          }finally{await vm.stop();}
        `;
        expect(ok(invoke(["-e", source])).trim()).toBe("restored");
      }
      // A bad frame checksum must fail before the foreground command runs.
      const damaged = await Bun.file(zst).bytes();
      damaged[damaged.length - 1] ^= 0xff;
      await Bun.write(zst, damaged);
      const failure = run("echo should-not-run");
      expect(failure.exitCode).not.toBe(0);
      expect(failure.stdout.toString()).not.toContain("should-not-run");
      ok(invoke([cli, "cache", "clean"]));
      expect(await Bun.file(zst).exists()).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 180000);
}
