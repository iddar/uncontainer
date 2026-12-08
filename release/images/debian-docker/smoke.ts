import { defaultDockerRevision } from "../../../src/variant.js";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { join, resolve } from "node:path";
import { createKernel } from "unkernel/node";
import unkernel from "unkernel/package.json";

// Boot the exact bytes that will be released. No outbound network backend.
const output = resolve(process.argv[2]);
const file = "debian-docker.erofs";
const path = join(output, file);
const vm = await createKernel({ distro: path, cpus: 1 });
try {
  const result = await vm.exec("sh", [
    "-ec",
    `for i in $(seq 20); do
       docker version --format '{{.Server.Version}}' >/tmp/version && break
       sleep 0.2
     done
     test -s /tmp/version
     cat /tmp/version
     docker compose version --short
     tar -chf /tmp/test.tar -C / bin/dash lib/aarch64-linux-gnu/libc.so.6 lib/ld-linux-aarch64.so.1
     docker import /tmp/test.tar local/smoke >/dev/null
     test "$(docker run --rm local/smoke /bin/dash -c 'echo ready')" = ready`,
  ]);
  if (result.exitCode !== 0) throw new Error(result.stderr);
  const versions = result.stdout.trim().split("\n");
  if (versions.length !== 2 || versions.some((v) => !/^v?\d/.test(v)))
    throw new Error(`Unexpected Docker versions: ${result.stdout}`);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  await Bun.write(
    join(output, "debian-docker.json"),
    JSON.stringify(
      {
        variant: "debian:docker",
        version:
          process.env.GITHUB_REF_NAME?.match(
            /^image-debian-docker-v([1-9]\d*)$/,
          )?.[1] ?? defaultDockerRevision,
        unkernelVersion: unkernel.version,
        file,
        size: Bun.file(path).size,
        sha256: hash.digest("hex"),
        dockerVersion: versions[0],
        composeVersion: versions[1],
      },
      null,
      2,
    ) + "\n",
  );
} finally {
  await vm.stop();
}
