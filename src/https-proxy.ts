import { createSecureServer } from "node:http2";
import { request, type IncomingHttpHeaders } from "node:http";
import { connect, createServer } from "node:net";
import { join } from "node:path";
import { directories, domain, home, registry } from "./https-routes.js";
import { announceListener } from "./https-listener.js";
import { once } from "node:events";
import { networkInterfaces } from "node:os";

function clean(headers: IncomingHttpHeaders, upgrade = false) {
  const copy = { ...headers };
  const skip = [
    "connection",
    "keep-alive",
    "proxy-connection",
    "transfer-encoding",
    "te",
    "trailer",
    "upgrade",
    ...(headers.connection ?? "")
      .toLowerCase()
      .split(",")
      .map((s) => s.trim()),
  ];
  for (const key of Object.keys(copy))
    if (
      key.startsWith(":") ||
      skip.includes(key) ||
      key.startsWith("x-forwarded-") ||
      key === "forwarded"
    )
      delete copy[key];
  if (upgrade) {
    copy.connection = "Upgrade";
    copy.upgrade = "websocket";
  }
  return copy;
}

export async function proxy(port: number, inherited: number[] = []) {
  const runtime = directories();
  const db = registry();
  const lookup = db.query<{ generation: string | null }, [string]>(
    "SELECT generation FROM routes WHERE name=?",
  );
  function target(authority: string) {
    const hostname = authority.toLowerCase().replace(/:\d+$/, "");
    if (!hostname.endsWith("." + domain)) return;
    const gen = lookup.get(hostname.slice(0, -domain.length - 1))?.generation;
    if (gen) return join(runtime, gen);
  }
  const tls = createSecureServer({
    allowHTTP1: true,
    key: await Bun.file(join(home, "key.pem")).text(),
    cert: await Bun.file(join(home, "cert.pem")).text(),
  });
  tls.on("request", (req, res) => {
    const authority = String(
      req.headers[":authority"] ?? req.headers.host ?? "",
    );
    const socketPath = target(authority);
    const unavailable = () => {
      if (res.headersSent) res.destroy();
      else {
        res.writeHead(503, { "cache-control": "no-store" });
        res.end("Application unavailable\n");
      }
    };
    if (!socketPath) return unavailable();
    const headers = clean(req.headers);
    headers.host = authority;
    const upstream = request(
      { socketPath, method: req.method, path: req.url, headers, agent: false },
      (reply) => {
        res.writeHead(reply.statusCode ?? 502, clean(reply.headers));
        reply.on("error", () => res.destroy());
        reply.pipe(res);
      },
    );
    upstream.on("error", unavailable);
    res.on("close", () => upstream.destroy());
    req.on("error", () => upstream.destroy());
    req.pipe(upstream);
  });
  tls.on("upgrade", (req, client, head) => {
    const path = target(req.headers.host ?? "");
    if (!path || req.headers.upgrade?.toLowerCase() !== "websocket")
      return client.end(
        "HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n",
      );
    const upstream = connect(path);
    let ready = false;
    const unavailable = () =>
      ready
        ? client.destroy()
        : client.end(
            "HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n",
          );
    upstream.once("error", unavailable);
    upstream.once("end", () => {
      if (ready) client.end();
      else unavailable();
    });
    client.on("error", () => upstream.destroy());
    client.on("close", () => upstream.destroy());
    upstream.once("connect", () => {
      upstream.once("data", () => {
        ready = true;
      });
      const lines = [`GET ${req.url} HTTP/1.1`];
      for (const [key, value] of Object.entries(clean(req.headers, true)))
        for (const item of Array.isArray(value) ? value : [value])
          if (item !== undefined) lines.push(`${key}: ${item}`);
      upstream.write(lines.join("\r\n") + "\r\n\r\n");
      if (head.length) upstream.write(head);
      upstream.pipe(client, { end: false });
      client.pipe(upstream);
    });
  });
  tls.listen(0, "127.0.0.1");
  await once(tls, "listening");
  const address = tls.address();
  if (!address || typeof address === "string")
    throw new Error("Missing TLS listener");
  const listeners = [];
  try {
    const loopbacks = [{ host: "127.0.0.1", port }];
    if (!inherited.length) {
      const v6 = Object.values(networkInterfaces())
        .flat()
        .some((iface) => iface?.address === "::1");
      if (v6) loopbacks.push({ host: "::1", port });
      else
        console.error(
          "IPv6 loopback is unavailable on this system. Using IPv4 loopback.",
        );
    }
    for (const options of inherited.length
      ? inherited.map((fd) => ({ fd }))
      : loopbacks) {
      const server = createServer((socket) => {
        const peer = connect(address.port, "127.0.0.1");
        socket.on("error", () => peer.destroy());
        peer.on("error", () => socket.destroy());
        socket.on("close", () => peer.destroy());
        peer.on("close", () => socket.destroy());
        socket.pipe(peer);
        peer.pipe(socket);
      });
      server.listen(options);
      await once(server, "listening");
      listeners.push(server);
    }
    announceListener(port);
    console.error(`Local HTTPS proxy listening on port ${port}`);
  } catch (error) {
    for (const listener of listeners) listener.close();
    tls.close();
    db.close();
    throw error;
  }
}
