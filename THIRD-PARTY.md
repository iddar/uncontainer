# Third-party notices

The [MIT license](LICENSE) covers unContainer's own code. Each standalone executable also carries the following software. Its authors retain their copyrights and its component licenses apply.

| Component in the executable                    | Version                                                   | Notices and source material                                                                                                                                                                                                                               |
| ---------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bun runtime and TypeScript loader              | 1.4.4, commit `38afee6c84fcf48c0edb2466aa4b27d287a59c30`  | [Upstream license and credits](licenses/bun/LICENSE.md), [native dependency notices](licenses/bun/native-dependencies.txt), [Node notices](licenses/bun/Node-LICENSE), [Node fallback packages](licenses/bun/node-fallbacks.txt). Source in `bun.tar.gz`. |
| JavaScriptCore and WebKit code linked with Bun | oven-sh/WebKit `d6375c72affe0f70222cdcb45012b10f0bf3a9d5` | [GNU Library GPL v2](licenses/bun/JavaScriptCore-COPYING.LIB) and individual file notices. The `webkit.tar.gz` build tree accompanies the runtime source.                                                                                                 |
| TinyCC linked with Bun                         | oven-sh/tinycc `05f0fafaa3be31e31d7b4b5c17dc60f62c991171` | [GNU LGPL v2.1](licenses/bun/TinyCC-COPYING). Source in `tinycc.tar.gz`; Bun's tree contains its patch and build rules.                                                                                                                                   |
| unkernel SDK and kernel bundle                 | `0.3.0-261208-e33fa0c`                                    | [SDK MIT license](licenses/unkernel/LICENSE-MIT), [GPLv2](licenses/unkernel/LICENSE), [upstream notices](licenses/unkernel/THIRD-PARTY.md). Source, kernel patches, guest programs and build scripts in `unkernel.tar.gz`.                                |
| Linux in the Wasm bundle                       | 7.3.8 plus unkernel patches                               | Base source in `linux.tar.xz`; patch series and build configuration in the unkernel source.                                                                                                                                                               |
| BusyBox in the initial RAM filesystem          | Alpine aarch64 `busybox-static-1.37.0-r31`                | GPL-2.0-only. Upstream source in `busybox.tar.bz2`; Alpine patches, configuration and APKBUILD under `main/busybox` in `alpine-aports.tar.gz`.                                                                                                            |

Bun reports ICU 78.1. The [bundled ICU notices](licenses/bun/ICU-LICENSE) reproduce the [upstream license file](https://github.com/unicode-org/icu/blob/release-78.1/LICENSE).

Alpine’s static BusyBox uses musl. Its [copyright notice](licenses/unkernel/musl-COPYRIGHT), upstream source in `musl.tar.gz`, and the `main/musl` recipe from the same Alpine source tree accompany the release.

Debian and Alpine guest images are fetched separately on first use. Debian’s package-specific copyright files live under `/usr/share/doc` in the guest. The standalone build embeds the base kernel asset from the unkernel npm package. Upstream's notices also describe optional graphics assets distributed in that npm package.

The optional `debian:docker` download has a separate image release with its package inventory, corresponding sources and checksums. See the [image notices](release/images/debian-docker/NOTICES.md).

Download the source archives from the same release as your executable. [Rebuild and relinking instructions](release/README.md) identify each archive and explain how to substitute modified components.
