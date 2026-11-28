import { expect, test, mock } from "bun:test";
import type { NetBackend } from "unkernel/node";
import { guestNetwork } from "../src/network.js";

test("restricted guests resolve and dial only the configured IPv4 endpoints", async () => {
  const lookup = mock(async () => ["192.0.2.10", "192.0.2.11"]);
  const handle = {
    buffered: 0,
    write() {},
    end() {},
    destroy() {},
    pause() {},
    resume() {},
  };
  const connect = mock(() => handle);
  const factory = mock((): NetBackend => ({ lookup, connect }));
  expect(await guestNetwork("none", factory)).toBeUndefined();
  expect(factory).not.toHaveBeenCalled();
  const net = (await guestNetwork(
    ["registry.test:443", "192.0.2.12:80"],
    factory,
  ))!;
  expect(await net.lookup("REGISTRY.TEST")).toEqual([
    "192.0.2.10",
    "192.0.2.11",
  ]);
  await expect(net.lookup("other.test")).rejects.toThrow();
  expect(lookup.mock.calls).toHaveLength(1);

  const events = {
    onConnect() {},
    onData() {},
    onDrain() {},
    onEnd() {},
    onClose: mock(() => {}),
  };
  for (const host of ["192.0.2.10", "192.0.2.11"])
    net.connect({ host, port: 443 }, events);
  net.connect({ host: "192.0.2.12", port: 80 }, events);
  net.connect({ host: "192.0.2.11", port: 80 }, events);
  net.connect({ host: "192.0.2.13", port: 443 }, events);
  await Promise.resolve();
  expect(connect).toHaveBeenCalledTimes(3);
  expect(events.onClose).toHaveBeenCalledTimes(2);
});
