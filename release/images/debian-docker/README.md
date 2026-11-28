# Build the Debian Docker guest image

The `Debian Docker image` workflow runs on a native ARM64 Linux runner. A
manual run builds the EROFS image, boots it offline under unKernel, runs a
container and packages its corresponding sources as a downloadable artifact.
Pushing the matching image tag publishes that artifact in its own GitHub Release.
The first revision uses `image-debian-docker-v1`. The image release keeps the
CLI release selected as GitHub's latest release.

To reproduce the image build on an ARM64 machine with Docker, Bun and Python
3.11+, run these commands from the project root:

```sh
bun install --frozen-lockfile
out="$PWD/dist/image-v1"
mkdir -p "$out"
base=$(bun -e 'import {fetchDistro} from "unkernel/node"; console.log(await fetchDistro("debian"))')
docker run --rm --platform linux/arm64 \
  -v "$base:/base.erofs:ro" -v "$out:/out" \
  -v "$PWD/release/images/debian-docker:/recipe:ro" \
  -v "$PWD/licenses/unkernel:/licenses:ro" \
  debian@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0 \
  sh /recipe/build.sh
bun release/images/debian-docker/smoke.ts "$out"
python3 release/images/debian-docker/sources.py "$out"
```

The recipe verifies the base image's SHA-256 and uses Debian's signed snapshot
package indices for the pinned date. Docker Engine and Compose versions in
the manifest come from the offline boot of the resulting image. Docker on the
build host is used to prepare the filesystem. Users boot the published
`.erofs` with unContainer.

Each image revision has its own tag. Tagged builds record the numeric revision
from `image-debian-docker-vN` in the manifest. After publication the registry
lists it for the exact unKernel version tested by the build. Existing CLI users
can select a compatible revision with `uncontainer update image debian:docker`.
