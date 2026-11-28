import { Database } from "bun:sqlite";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  lstatSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { X509Certificate, createPrivateKey } from "node:crypto";
import { execFileSync } from "node:child_process";
import { listeners } from "./https-listener.js";
import { directories, domain, home } from "./https-routes.js";

const mac = process.platform === "darwin";
const root = join(home, "rootCA.pem");
const keychain = join(homedir(), "Library/Keychains/login.keychain-db");
const label = "org.uncontainer.https";
const plist = join(homedir(), "Library/LaunchAgents", label + ".plist");
const unit = `gui/${process.getuid?.()}`;
function run(cmd: string, args: string[], env = process.env) {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
}
function nssStores() {
  const dirs = [
    join(homedir(), ".local/share/pki/nssdb"),
    join(homedir(), ".pki/nssdb"),
  ];
  for (const base of [".mozilla/firefox", ".config/mozilla/firefox"]) {
    const firefox = join(homedir(), base);
    if (!existsSync(firefox)) continue;
    const candidates = readdirSync(firefox).map((dir) => join(firefox, dir));
    const profiles = join(firefox, "profiles.ini");
    if (existsSync(profiles)) {
      for (const block of readFileSync(profiles, "utf8").split(/^\[/m)) {
        if (!/^Profile\d+\]/.test(block)) continue;
        const path = /^Path=(.+)$/m.exec(block)?.[1].trim();
        if (path) candidates.push(resolve(firefox, path));
      }
    }
    dirs.push(...candidates.filter((dir) => existsSync(join(dir, "cert9.db"))));
  }
  return dirs;
}
function trust(add: boolean) {
  const ca = new X509Certificate(readFileSync(root));
  const fingerprint = ca.fingerprint256.replaceAll(":", "");
  if (mac) {
    if (add)
      run("/usr/bin/security", [
        "add-trusted-cert",
        "-r",
        "trustRoot",
        "-p",
        "ssl",
        "-k",
        keychain,
        root,
      ]);
    else {
      const found = run("/usr/bin/security", [
        "find-certificate",
        "-a",
        "-Z",
        keychain,
      ]);
      if (found.includes(fingerprint)) {
        run("/usr/bin/security", ["remove-trusted-cert", root]);
        run("/usr/bin/security", [
          "delete-certificate",
          "-Z",
          fingerprint,
          keychain,
        ]);
      }
    }
  } else {
    const name = "Uncontainer " + fingerprint;
    const manifest = join(home, "nss-stores.json");
    const saved: string[] = existsSync(manifest)
      ? JSON.parse(readFileSync(manifest, "utf8"))
      : [];
    const stores = new Set([...saved, ...nssStores()]);
    if (add)
      writeFileSync(manifest, JSON.stringify([...stores]), { mode: 0o600 });
    for (const dir of stores) {
      const db = "sql:" + dir;
      if (!existsSync(join(dir, "cert9.db"))) {
        if (!add) continue;
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        run("certutil", ["-N", "-d", db, "--empty-password"]);
      }
      if (add)
        run("certutil", ["-A", "-d", db, "-n", name, "-t", "C,,", "-i", root]);
      else if (run("certutil", ["-L", "-d", db]).includes(name)) {
        const present = new X509Certificate(
          run("certutil", ["-L", "-d", db, "-n", name, "-a"]),
        );
        if (present.fingerprint256 === ca.fingerprint256)
          run("certutil", ["-D", "-d", db, "-n", name]);
      }
    }
  }
}
function validLeaf() {
  try {
    const leaf = new X509Certificate(readFileSync(join(home, "cert.pem")));
    return (
      Date.parse(leaf.validTo) > Date.now() + 30 * 86400_000 &&
      leaf.checkHost("checkout." + domain) &&
      leaf.checkPrivateKey(
        createPrivateKey(readFileSync(join(home, "key.pem"))),
      ) &&
      leaf.verify(new X509Certificate(readFileSync(root)).publicKey)
    );
  } catch {
    return false;
  }
}
function xml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
const agentMarker = "<!-- Managed by Uncontainer HTTPS -->";
function checkAgentFile() {
  if (
    existsSync(plist) &&
    (!lstatSync(plist).isFile() ||
      !readFileSync(plist, "utf8").includes(agentMarker))
  )
    throw new Error(`Another file already uses ${plist}.`);
}
function startAgent() {
  const args = [
    process.execPath,
    ...(Bun.isStandaloneExecutable ? [] : [resolve(process.argv[1])]),
    "https",
    "--launchd",
  ];
  const sockets = ["IPv4", "IPv6"]
    .map(
      (family, i) =>
        `<key>${family}</key><dict><key>SockFamily</key><string>${family}</string><key>SockNodeName</key><string>${i ? "::1" : "127.0.0.1"}</string><key>SockServiceName</key><string>443</string></dict>`,
    )
    .join("");
  mkdirSync(join(homedir(), "Library/LaunchAgents"), { recursive: true });
  const content = `<?xml version="1.0" encoding="UTF-8"?>${agentMarker}<plist version="1.0"><dict><key>Label</key><string>${label}</string><key>ProgramArguments</key><array>${args.map((arg) => "<string>" + xml(arg) + "</string>").join("")}</array><key>EnvironmentVariables</key><dict><key>XDG_DATA_HOME</key><string>${xml(resolve(home, "../.."))}</string></dict><key>Sockets</key><dict>${sockets}</dict></dict></plist>`;
  if (existsSync(plist) && readFileSync(plist, "utf8") !== content)
    throw new Error(
      `An existing launch agent uses ${plist}. Disable it before enabling HTTPS again.`,
    );
  writeFileSync(plist, content, { mode: 0o600 });
  if (Bun.spawnSync(["launchctl", "print", unit + "/" + label]).exitCode !== 0)
    run("launchctl", ["bootstrap", unit, plist]);
}
async function launchSockets() {
  const { dlopen, ptr, read } = await import("bun:ffi");
  const lib = dlopen("/usr/lib/libSystem.B.dylib", {
    launch_activate_socket: { args: ["cstring", "ptr", "ptr"], returns: "i32" },
    free: { args: ["ptr"], returns: "void" },
  });
  return ["IPv4", "IPv6"].map((name) => {
    const result = new BigUint64Array(1),
      count = new BigUint64Array(1);
    const rc = lib.symbols.launch_activate_socket(
      ptr(Buffer.from(name + "\0")),
      ptr(result),
      ptr(count),
    );
    if (rc || count[0] !== 1n)
      throw new Error(`Could not activate ${name} socket (error ${rc})`);
    const array = Number(result[0]) as ReturnType<typeof ptr>;
    const fd = read.i32(array);
    lib.symbols.free(array);
    return fd;
  });
}
export async function httpsCommand(args: string[]) {
  const [action, ...rest] = args;
  if (action === "proxy" || action === "--launchd") {
    if (
      !existsSync(join(home, "cert.pem")) ||
      !existsSync(join(home, "key.pem"))
    )
      throw new Error("Enable local HTTPS first: uncontainer https enable");
    const port =
      rest.length === 0
        ? mac
          ? 443
          : 8443
        : rest.length === 2 && rest[0] === "--port" && /^\d+$/.test(rest[1])
          ? Number(rest[1])
          : 0;
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      throw new Error("Usage: uncontainer https proxy [--port PORT]");
    const { proxy } = await import("./https-proxy.js");
    await proxy(port, action === "--launchd" ? await launchSockets() : []);
    return 0;
  }
  if (!["enable", "disable"].includes(action) || rest.length)
    throw new Error(
      "Usage: uncontainer https enable | disable | proxy [--port PORT]",
    );
  if (!mac && process.platform !== "linux")
    throw new Error("Local HTTPS requires macOS or Linux");
  directories();
  if (action === "disable" && !existsSync(root)) {
    console.log("Local HTTPS is already disabled.");
    return 0;
  }
  if (mac) checkAgentFile();
  const mkcert =
    Bun.which("mkcert") ??
    ["/opt/homebrew/bin/mkcert", "/usr/local/bin/mkcert"].find(existsSync);
  if (action === "enable" && !mkcert)
    throw new Error(
      mac
        ? "Install mkcert with Homebrew (brew install mkcert), then run this command again."
        : "Install mkcert using your distribution's package manager, then run this command again.",
    );
  if (!mac && !Bun.which("certutil"))
    throw new Error(
      "Install NSS certutil for this account's browser certificate stores (Debian: libnss3-tools).",
    );
  if (action === "enable")
    console.log("Detected mkcert " + run(mkcert!, ["-version"]).trim());
  console.log(
    action === "enable"
      ? "Uncontainer will create a local certificate authority and trust it for HTTPS in your account. Browsers can trust any site certificate signed by this root. Its private key stays on this machine. " +
          (mac
            ? "macOS may ask for your account password. Enter it only in the macOS dialog. A user launch agent will listen on loopback port 443."
            : "Uncontainer will update your Chromium and Firefox user certificate stores.")
      : "Uncontainer will remove this account's local HTTPS trust and keys. Approve the operating system dialog if prompted.",
  );
  if (prompt("Continue? [y/N]")?.toLowerCase() !== "y") return 1;
  const lock = new Database(join(home, "setup.sqlite"), { create: true });
  try {
    lock.exec("BEGIN IMMEDIATE");
  } catch (error) {
    lock.close();
    if ((error as { code?: string }).code === "SQLITE_BUSY")
      throw new Error("Another local HTTPS setup is in progress.");
    throw error;
  }
  try {
    if (action === "enable") {
      if (existsSync(root) && !existsSync(join(home, "rootCA-key.pem")))
        throw new Error(
          "The local CA private key is missing. Disable and enable local HTTPS to replace it.",
        );
      const renew = !validLeaf();
      if (renew)
        run(
          mkcert!,
          [
            "-cert-file",
            join(home, "cert.pem"),
            "-key-file",
            join(home, "key.pem"),
            "*." + domain,
          ],
          { ...process.env, CAROOT: home },
        );
      trust(true);
      if (renew) await listeners(true);
      if (mac) {
        run("/usr/bin/security", [
          "verify-cert",
          "-c",
          join(home, "cert.pem"),
          "-p",
          "ssl",
          "-s",
          "checkout." + domain,
        ]);
        startAgent();
      }
      console.log(
        mac
          ? "Local HTTPS is enabled on port 443."
          : "Local HTTPS trust is enabled. Start the listener with: uncontainer https proxy",
      );
    } else {
      if (mac && existsSync(plist)) {
        if (
          Bun.spawnSync(["launchctl", "print", unit + "/" + label]).exitCode ===
          0
        )
          run("launchctl", ["bootout", unit + "/" + label]);
        rmSync(plist);
      }
      await listeners(true);
      trust(false);
      for (const file of [
        "cert.pem",
        "key.pem",
        "rootCA.pem",
        "rootCA-key.pem",
        "nss-stores.json",
      ])
        rmSync(join(home, file), { force: true });
      console.log("Local HTTPS trust and keys removed.");
    }
  } catch (error) {
    if (action === "enable" && existsSync(root))
      throw new Error(
        `${error instanceof Error ? error.message : error}\nRun 'uncontainer https enable' to retry, or 'uncontainer https disable' to remove the local CA.`,
      );
    throw error;
  } finally {
    lock.close();
  }
  return 0;
}
