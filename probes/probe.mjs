import { createKernel, fetchDistro } from "unkernel/node";

const distro = await fetchDistro("debian");
const vm = await createKernel({ distro });
try {
  const result = await vm.exec("/bin/sh", [
    "-ec",
    [
      ". /etc/os-release",
      'echo "$PRETTY_NAME"',
      "uname -m",
      "getconf GNU_LIBC_VERSION",
    ].join("\n"),
  ]);
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.exitCode ?? 1;
} finally {
  await vm.stop();
}
