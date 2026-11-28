import { expect, test } from "bun:test";
import { once } from "node:events";
import { createServer, connect } from "node:net";
import { createKernel, fetchDistro } from "unkernel/node";
import { prepareGuest } from "../src/https-guest.js";
import { parseRoute } from "../src/https-routes.js";

test("local HTTPS names and guest ports", () => {
  expect(parseRoute("checkout:4100").name).toBe("checkout");
  expect(parseRoute("4100").name).toBe(parseRoute("5100").name);
  for (const value of [
    "../x:80",
    "checkout:0",
    "a.b:443",
    "checkout:65536",
    "-a:443",
    "a-:80",
  ])
    expect(() => parseRoute(value)).toThrow();
});

for (const distro of ["debian", "alpine"] as const) {
  test(`HTTPS authenticates the connected peer after guest port reuse on ${distro}`, async () => {
    const vm = await createKernel({ distro: await fetchDistro(distro) });
    const listener = createServer();
    try {
      await vm.exec("mkdir", ["-p", "/work"], { user: "root" });
      const guest = await prepareGuest(vm, distro);
      const cmd =
        distro === "debian"
          ? [
              "perl",
              "-MIO::Socket::INET",
              "-e",
              '$s=IO::Socket::INET->new(LocalAddr=>"127.0.0.1",LocalPort=>7171,Listen=>3,ReuseAddr=>1) or die $!; open F,">/tmp/ready";close F;$c=$s->accept();$line=<$c>;print $c ("Checkout" x 32768) if $line;',
            ]
          : ["sh", "-ec", "touch /tmp/ready; exec nc -l -p 7171 -e /tmp/reply"];
      await vm.exec("sh", [
        "-ec",
        "cat > /tmp/reply <<'EOF'\n#!/bin/sh\nread line && awk 'BEGIN {for (i=0;i<32768;i++) printf \"Checkout\"}'\nEOF\nchmod +x /tmp/reply",
      ]);
      const child = await guest.spawn(cmd[0], cmd.slice(1));
      const ended = Promise.all([
        child.ended,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      await child.stdin.close();
      listener.on(
        "connection",
        (s) => void guest.bridge(s, 7171).catch(() => s.destroy()),
      );
      listener.listen(0, "127.0.0.1");
      await once(listener, "listening");
      const address = listener.address();
      if (!address || typeof address === "string")
        throw new Error("No test listener");
      async function exchange() {
        const client = connect((address as { port: number }).port, "127.0.0.1");
        const chunks: Buffer[] = [];
        client.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        const closed = once(client, "close");
        client.setTimeout(12000, () =>
          client.destroy(new Error("Guest exchange timed out")),
        );
        client.write("request\n");
        await closed;
        return Buffer.concat(chunks).toString();
      }
      const waitReady = () =>
        vm.exec("sh", [
          "-ec",
          "i=0; until test -f /tmp/ready; do i=$((i+1)); test $i -lt 80; sleep .05; done",
        ]);
      expect((await waitReady()).exitCode).toBe(0);
      expect(await exchange()).toBe("Checkout".repeat(32768));
      expect((await ended)[0].type).toBe("exit");
      await vm.exec("rm", ["/tmp/ready"]);
      // Same default guest user, port, ordinary HTTP-compatible byte stream,
      // and still-live host forwarder. Only the registration is different.
      const sibling = await vm.spawn(cmd[0], cmd.slice(1), { pty: false });
      expect((await waitReady()).exitCode).toBe(0);
      expect(await exchange()).toBe("");
      sibling.kill("SIGKILL");
    } finally {
      listener.close();
      await vm.stop();
    }
  }, 60000);
}

test("a late exit cannot unregister the replacement or hand the name to another worktree", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = mkdtempSync(join(tmpdir(), "uncontainer-https-test-"));
  const run = Bun.spawnSync(
    [
      process.execPath,
      "-e",
      `
    import {instance,registry,directories} from ${JSON.stringify(join(import.meta.dir, "../src/https-routes.ts"))};
    const route={owner:"/checkout",name:"checkout",port:5173};
    const a=instance(route), b=instance({...route,port:5199}), other=instance({...route,owner:"/catalog"});
    try {
      a.register(); b.register(); a.close();
      try { other.register(); throw Error("Unexpected registration"); }
      catch(e) {if(!e.message.includes("another worktree"))throw e;}
      if(!b.socket.endsWith(registry().query("SELECT generation FROM routes").get().generation))throw Error("Lost replacement");
      console.log(directories());
    }finally{b.close();other.close();}
  `,
    ],
    { env: { ...process.env, XDG_DATA_HOME: root } },
  );
  try {
    expect(run.exitCode).toBe(0);
  } finally {
    const runtime = run.stdout.toString().trim();
    if (runtime.startsWith("/tmp/uncontainer-https-"))
      rmSync(runtime, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});
