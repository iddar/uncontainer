# Executed as root inside the disposable Alpine builder, without network.
set -eu
cd /tmp/recipe
apk --no-network add builder/*.apk >&2
mkdir root upper work
mount -t overlay overlay -o "lowerdir=/run/kw-lower/kw/distro,upperdir=$PWD/upper,workdir=$PWD/work" root
apk --root "$PWD/root" --no-network add guest/*.apk >&2
chroot root /usr/bin/zstd --version >&2
mkfs.erofs --quiet -L kwroot -U 64292d60-e6d1-47c6-9b62-95d86b116300 -T 1795737600 image.erofs root
cat image.erofs
