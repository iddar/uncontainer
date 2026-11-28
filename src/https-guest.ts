import { pipeline } from "node:stream/promises";
import type { Socket } from "node:net";
import type { createKernel } from "unkernel/node";
import type { Distro } from "./project.js";

type Kernel = Awaited<ReturnType<typeof createKernel>>;
const dir = "/run/uncontainer-https";

// FD 3 is already connected. Find the accepted end of this exact TCP connection,
// then check its owner against the pinned namespace before moving any HTTP bytes.
// A bare listener, PID or port cannot establish the identity of the peer.
const authenticate = `set -eu
ns=$(stat -Lc %i /run/uncontainer-https/namespace)
device=$(stat -Lc %d /proc/$$/fd/3)
socket=$(readlink /proc/$$/fd/3)
inode=$(printf '%s' "$socket" | tr -cd '0-9')
tcp_tables=/proc/net/tcp
if [ -r /proc/net/tcp6 ]; then tcp_tables="$tcp_tables /proc/net/tcp6"; fi
peer_inode() {
  awk -v inode="$inode" '
    function endpoint(addr) {
      sub(/^0000000000000000FFFF0000/, "", addr)
      return addr
    }
    $4 == "01" {
      a=endpoint($2); b=endpoint($3)
      if ($10 == inode) { localaddr=a; remote=b }
      peers[a "/" b]=$10
    }
    END { if (localaddr != "") print peers[remote "/" localaddr] }
  ' $tcp_tables
}
verified() {
  for proc in /proc/[0-9]*; do (
    cd "$proc" 2>/dev/null || exit 1
    [ "$(readlink ns/pid)" = "pid:[$ns]" ] || exit 1
    stat -Lc '%d:%i' fd/* 2>/dev/null | grep -Fxq "$device:$1"
  ) && return 0; done
  return 1
}
i=0
while [ "$i" -lt 20 ]; do
  peer=$(peer_inode)
  if [ -n "$peer" ] && [ "$peer" != 0 ] && verified "$peer"; then
    exec 7<&0
    cat <&7 >&3 &
    writer=$!
    trap 'kill "$writer" 2>/dev/null || true' EXIT
    cat <&3
    exit
  fi
  i=$((i+1))
  sleep 0.025
done
exit 1`;

export async function prepareGuest(vm: Kernel, distro: Distro) {
  const setup = await vm.exec(
    "sh",
    [
      "-ec",
      `mkdir -m 700 ${dir}
touch ${dir}/namespace
cat > ${dir}/authenticate <<'UNCONTAINER_END'
${authenticate}
UNCONTAINER_END
cat > ${dir}/connected <<'UNCONTAINER_END'
#!/bin/sh
exec 3<&0 0<&4 1>&5
. /run/uncontainer-https/authenticate
UNCONTAINER_END
chmod 700 ${dir}/connected`,
    ],
    { user: "root" },
  );
  if (setup.exitCode)
    throw new Error(
      setup.stderr || "Could not prepare HTTPS instance authentication",
    );
  return {
    spawn(command: string, args: string[]) {
      // Only this namespace's init launches the registered command. The kernel
      // tears down its descendants when init exits, including on a crash.
      return vm.spawn(
        "unshare",
        [
          "-pf",
          "--",
          "sh",
          "-ec",
          `mount --bind /proc/self/ns/pid ${dir}/namespace
exec unshare -m --mount-proc -- su -s /bin/sh -c 'exec setpriv --no-new-privs "$@"' -- user sh "$@"`,
          "sh",
          command,
          ...args,
        ],
        { user: "root", cwd: "/work", pty: false },
      );
    },
    async bridge(socket: Socket, port: number) {
      const child = await (distro === "alpine"
        ? vm.spawn(
            "sh",
            [
              "-ec",
              `exec 4<&0 5>&1; exec nc 127.0.0.1 "$1" -e ${dir}/connected`,
              "sh",
              String(port),
            ],
            { user: "root", pty: false },
          )
        : vm.spawn(
            "bash",
            [
              "-ec",
              `exec 3<>/dev/tcp/127.0.0.1/"$1"; . ${dir}/authenticate`,
              "bash",
              String(port),
            ],
            { user: "root", pty: false },
          ));
      const disconnect = () => void child.close().catch(() => {});
      socket.once("close", disconnect);
      try {
        if (socket.destroyed) return;
        await Promise.all([
          pipeline(socket, child.stdin),
          pipeline(child.stdout, socket),
          new Response(child.stderr).text(),
          child.ended,
        ]);
      } finally {
        socket.removeListener("close", disconnect);
        socket.destroy();
        await child.close().catch(() => {});
      }
    },
  };
}
