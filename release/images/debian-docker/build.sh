#!/bin/sh
# Run as root in an ARM64 Debian trixie build container. /out is an empty volume.
set -eu
export LC_ALL=C DEBIAN_FRONTEND=noninteractive
test "$(dpkg --print-architecture)" = arm64
apt-get -qq update
apt-get -yq install --no-install-recommends erofs-utils ca-certificates > /dev/null
echo '15c80aff5089bf6cbcd82964bcecafa1bea5086aa526170bcbd4974b947cdf78  /base.erofs' | sha256sum -c -
root=$(mktemp -d)
fsck.erofs --extract="$root" /base.erofs

# Only the image's package installation uses these temporary builder settings.
cd "$root"
cp -a etc/resolv.conf /tmp/orig-resolv 2>/dev/null || :
cp -L --remove-destination /etc/resolv.conf etc/resolv.conf
install -D -m 644 /etc/ssl/certs/ca-certificates.crt tmp/snapshot-ca.crt
mv etc/apt/sources.list.d/debian.sources /tmp/orig-debian.sources
cat > etc/apt/sources.list.d/debian.sources <<'SOURCES'
Types: deb
URIs: https://snapshot.debian.org/archive/debian/20261127T000000Z/
Suites: trixie trixie-updates
Components: main
Signed-By: /usr/share/keyrings/debian-archive-keyring.pgp
Check-Valid-Until: no

Types: deb
URIs: https://snapshot.debian.org/archive/debian-security/20261127T000000Z/
Suites: trixie-security
Components: main
Signed-By: /usr/share/keyrings/debian-archive-keyring.pgp
Check-Valid-Until: no
SOURCES
# The chroot has no init or device mounts. Service startup belongs to the guest.
printf '#!/bin/sh\nexit 101\n' > usr/sbin/policy-rc.d
chmod +x usr/sbin/policy-rc.d
touch dev/null
chmod 666 dev/null
chroot . apt-get -o Acquire::https::CaInfo=/tmp/snapshot-ca.crt -o APT::Update::Error-Mode=any update
chroot . apt-get -o Acquire::https::CaInfo=/tmp/snapshot-ca.crt install -y --no-install-recommends docker.io docker-cli docker-compose crun
# dockerd can start from sysv-rc before the first interactive docker command.
install -d -m 0755 etc/docker
cat > etc/docker/daemon.json <<'DOCKER'
{
  "ip6tables": false,
  "default-cgroupns-mode": "host",
  "default-runtime": "kw-crun",
  "runtimes": { "kw-crun": { "path": "/usr/local/libexec/kw-docker-runtime" } }
}
DOCKER
chroot . usermod -aG docker user
chroot . apt-get clean
mv /tmp/orig-debian.sources etc/apt/sources.list.d/debian.sources
rm -f dev/null etc/resolv.conf usr/sbin/policy-rc.d tmp/snapshot-ca.crt
if [ -L /tmp/orig-resolv ] || [ -f /tmp/orig-resolv ]; then cp -a /tmp/orig-resolv etc/resolv.conf; fi
rm -rf var/lib/apt/lists/*
# These optional desktop binaries are outside Debian's package inventory.
rm -f usr/lib/kw/wlandr usr/lib/kw/xwayland-satellite usr/bin/glimmer
rm -f var/cache/apt/pkgcache.bin var/cache/apt/srcpkgcache.bin
find var/log -type f -exec truncate -s 0 {} +

chroot . dpkg-query -W -f='${db:Status-Status}\t${binary:Package}\t${Version}\t${source:Package}\t${source:Version}\n' |
  LC_ALL=C sort | sed -n 's/^installed\t//p' > /out/debian-packages.tsv
test -s /out/debian-packages.tsv
chroot . dpkg-query -W -f='${Built-Using}, ${Static-Built-Using}\n' > /out/linked-sources.txt
mkdir -p usr/share/doc/uncontainer-image
install -m 644 /recipe/NOTICES.md usr/share/doc/uncontainer-image/README
install -m 644 /licenses/LICENSE usr/share/doc/uncontainer-image/COPYING
install -m 644 /licenses/LICENSE-MIT usr/share/doc/uncontainer-image/LICENSE-MIT
# Keep a stable filesystem identity and timestamps for this recipe revision.
mkfs.erofs --quiet -L kwroot -U 2eaee58d-4eed-42a8-9daf-c5ce35879ac0 -T 1795737600 -zzstd,level=6 -C131072 /out/debian-docker.erofs .
