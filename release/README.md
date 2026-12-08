# Release materials

A release contains one executable archive per host target, shared source archives and `SHA256SUMS`. Each executable archive includes unContainer's MIT license and the third-party notices. Keep the source files available beside both executable downloads.

## Versioning and changelog

Release tags are chosen explicitly. README edits, refactors and CI maintenance can land on `main` through the usual checks. Group changes that affect users under `Unreleased` in the [changelog](../CHANGELOG.md). Use the relevant headings from [Keep a Changelog](https://keepachangelog.com/en/1.1.0/): Added, Changed, Deprecated, Removed, Fixed and Security. Describe the effect on users in one bullet per change.

During 0.x, use a patch for compatible fixes and a minor for new features or breaking changes. Call out breaking changes and migration steps. From 1.0 onward, follow [Semantic Versioning](https://semver.org/) for the public CLI.

When preparing a release, move its bullets into a section named `## X.Y.Z - YYYY-MM-DD`, leaving `## Unreleased` at the top. Commit the notes with the changes being shipped. Preview them with `python3 scripts/release-notes.py vX.Y.Z`. Tag that commit when ready. CI requires a matching entry and uses its text for the GitHub release.

## Publish with GitHub Actions

Pull requests and pushes to `main` run formatting, type checks and integration tests on macOS ARM64 and Linux ARM64. To rehearse packaging, select **Actions → CI and releases → Run workflow**. The run builds both executables, collects the corresponding sources, verifies checksums, and boots each packaged binary on its target host. The downloadable `release-assets` workflow artifact is retained for three days.

To publish, push a stable version tag of the form `vMAJOR.MINOR.PATCH` on the intended commit. After the same checks pass, the workflow uploads the verified files to a draft and publishes them together on [GitHub Releases](https://github.com/iddar/uncontainer/releases). If an upload fails, rerun the failed jobs to resume the draft. Published releases are left intact.

### Optional Docker image

Use **Actions → Debian Docker image → Run workflow** to build the ARM64 filesystem, boot its Docker daemon and prepare the downloadable image and source assets. See the [image notices](images/debian-docker/NOTICES.md) for the inventory and source archive layout.

The CLI has a default image revision and remembers updates per unKernel version. Publish the matching image release (`image-debian-docker-v2` for this kernel) before tagging a CLI release that depends on it. Keep the image release outside GitHub's “Latest” CLI release. Tagged CLI builds boot the public variant with both packaged binaries before publication. Changes to documentation alone require neither an image rebuild nor a version tag.

## Update registry

In the GitHub Actions environment `site-production`, set the secret
`CLOUDFLARE_REGISTRY_API_TOKEN` to a Cloudflare deployment token authorized for
the `uncontainer-registry` Worker in the account named by `CLOUDFLARE_ACCOUNT_ID`.
A shared `CLOUDFLARE_API_TOKEN` also works if it can deploy both Workers.
To verify the credential after merging, run **Publish update registry** on
`main` and check that the stable version in
`https://registry.uncontainer.dev/v1/cli/stable.json` matches the latest GitHub release.

The `images` map in `/v1/index.json` links to catalogs for Debian, Alpine and
Debian with Docker. Base images come from the unKernel releases pinned by the
published CLI versions. The catalog checks each upstream manifest against the
GitHub asset size and SHA-256. Image entries include the guest architecture,
filesystem format, description, download size in bytes and release URL.
`assetCreatedAt` is the UTC time GitHub created the uploaded asset.
`publishedAt` is the release publication time. The filesystem build time is
unknown. Debian and Alpine also carry the upstream image ID, ABI and base ID.
The Docker variant carries its revision and Engine and Compose versions.

Publishing a CLI or Docker image release runs the registry deployment job. It
rebuilds the static catalog from public GitHub Releases and deploys it on
Cloudflare using the existing site-production environment. To retry a deploy,
run the Publish update registry workflow. To preview locally, authenticate
`gh`, run `python3 registry/build.py` and inspect `registry/dist/v1/`.

## Prepare a release locally

With Python 3.11+, Git, curl and the Bun revision in [sources.json](sources.json), run this from the source repository:

```sh
python3 scripts/package-release.py
cd dist/release
shasum -a 256 -c SHA256SUMS
```

Publish the files in this directory together. The command prepares local files only. Use `--output <new-directory>` to prepare another set; `dist/release-sources/` caches large inputs. Use `--webkit-checkout <path>` to reuse a Git checkout containing the pinned WebKit commit. When updating Bun or unkernel, update the source pins and notices to match the binaries.

## Rebuild the executable

Extract `uncontainer-source.tar.gz`, enter `uncontainer/` and run `bun install --frozen-lockfile`. The source archive includes the CLI, build commands and lockfile used for both targets. To compile, use the target and output flags documented in the [build guide](BUILD.md). Source archive URLs and hashes are recorded in [sources.json](sources.json). The SHA-256 of the WebKit archive produced from the pinned commit is in the release's `SHA256SUMS`.

## Rebuild Bun with modified JavaScriptCore or TinyCC

1. Extract `bun.tar.gz`. Inside its source directory, extract `webkit.tar.gz` to `vendor/WebKit`, stripping the archive's first path component. The archive contains WebKit's source, build configuration, libraries and tools. The root-level layout and JavaScript test collections are omitted.
2. Follow the prerequisites in the pinned Bun source. Edit JavaScriptCore in `vendor/WebKit/Source/JavaScriptCore`, then run `bun run build:local` as described in Bun's [relinking instructions](../licenses/bun/LICENSE.md). The TinyCC compiler rule and patch live under `scripts/build/deps/tinycc.ts` and `patches/tinycc/` in the Bun archive. The corresponding TinyCC source is included separately.
3. From the uncontainer source directory, supply your rebuilt Bun executable for the same target when compiling the application. For example, for macOS ARM64:

```sh
bun run build:bin --target=bun-darwin-arm64 \
  --compile-executable-path=/absolute/path/to/rebuilt/bun \
  --outfile dist/uncontainer-darwin-arm64
```

## Rebuild the kernel and initial RAM filesystem

The unkernel source archive includes `kernel/build.sh`, `kernel/patches/linux/`, the guest tools, initramfs sources, compiler patches and the upstream release workflow. Its Linux base is commit `5c986616994475d0e5f56f22dfddd2fadcd2c07b` (v7.3.8). The separate Linux archive supplies the unpatched source. For BusyBox, use Alpine's `main/busybox/APKBUILD`, patches and configuration at aports commit `c3ef5d10e6ef6528852c51f0564963e2f8c1be19` with the supplied 1.37.0 upstream source. This aports revision is recorded in the pinned Alpine package's metadata.

Follow the pinned unkernel README and `.github/workflows/release.yml` on Linux for the build prerequisites and release settings, including `KW_RELEASE=1`. The resulting asset is `vendor/build/bundle/unkernel.wasm`. To use your own build, copy that file over `node_modules/unkernel/dist/unkernel.wasm` in the uncontainer source checkout after installing dependencies, then run the standard `build:bin` command. The release packager checks the original kernel digest when preparing official artifacts.
