# unContainer Debian Docker image

Debian binary packages in this ARM64 filesystem retain their individual licenses.
Find their notices under `/usr/share/doc/<package>/copyright` and common license
texts under `/usr/share/common-licenses`. The release includes an inventory of
binary and source versions in `debian-packages.tsv`, Debian sources for installed
packages and their declared statically linked sources, and the corresponding
unKernel sources, licenses and guest scripts.

The Docker engine, command line and Compose plugin come from Debian's
`docker.io`, `docker-cli` and `docker-compose` packages. Docker and Debian
are trademarks of their respective owners. This image is maintained by unContainer.

The modified filesystem derives from unKernel's pinned Debian image. The release
recipe installs Docker, configures the guest user and omits the optional glimmer,
wlandr and xwayland-satellite binaries. unKernel's license texts accompany this notice.
The image uses the Linux kernel embedded in the separately distributed CLI.

To recover the sources, concatenate the numbered parts in order and extract the tar:

```sh
cat debian-docker-sources.tar.part-* | tar -xf -
```

Each Debian source directory contains a .dsc and its original source files,
including Debian changes. Use `dpkg-source -x <file>.dsc` to unpack a package.
The archive includes the image recipe, its build workflow and the unKernel
source tree archive containing the base image build scripts.
