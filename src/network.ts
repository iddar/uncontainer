import { isIPv4 } from "node:net";
import { directBackend, type NetBackend } from "unkernel/node";

export type NetworkPolicy = "none" | "full" | string[];

export function describeNetwork(policy: NetworkPolicy) {
  if (!Array.isArray(policy)) return { mode: policy, allow: [] };
  const allow = policy.map((rule) => {
    const [host, port] = rule.split(":");
    return { host, port: Number(port) };
  });
  return { mode: "allow", allow };
}

// Store canonical host:port pairs so sessions can compare explicit policies.
export function endpoint(value: string) {
  const match = /^([a-z0-9.-]+):(\d{1,5})$/i.exec(value);
  if (!match) return;
  const host = match[1].toLowerCase().replace(/\.$/, "");
  const port = Number(match[2]);
  if (port < 1 || port > 65535 || host.length > 253) return;
  if (
    !host
      .split(".")
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
    return;
  return host + ":" + port;
}

export async function guestNetwork(
  policy: NetworkPolicy,
  backend = directBackend,
): Promise<NetBackend | undefined> {
  if (policy === "none") return;
  const direct = backend();
  if (policy === "full") return direct;

  const names = new Map<string, string[]>();
  const allowed = new Set<string>();
  for (const rule of policy) {
    const [name, port] = rule.split(":");
    let addresses = names.get(name);
    if (!addresses) {
      addresses = isIPv4(name) ? [name] : await direct.lookup(name);
      if (!addresses.length) throw new Error(`No IPv4 address for ${name}`);
      names.set(name, addresses);
    }
    for (const address of addresses) allowed.add(address + ":" + port);
  }

  return {
    async lookup(name) {
      const addresses = names.get(name.toLowerCase());
      if (!addresses)
        throw Object.assign(new Error("DNS name is outside the allowlist"), {
          code: "ENOTFOUND",
        });
      return addresses;
    },
    connect(address, events) {
      if (allowed.has(address.host + ":" + address.port))
        return direct.connect(address, events);
      // The guest TCP stack expects a handle before receiving the refusal.
      let cancelled = false;
      queueMicrotask(() => {
        if (!cancelled)
          events.onClose(new Error("Destination is outside the allowlist"));
      });
      return {
        buffered: 0,
        write() {},
        end() {},
        destroy() {
          cancelled = true;
        },
        pause() {},
        resume() {},
      };
    },
    close() {
      direct.close?.();
    },
  };
}
