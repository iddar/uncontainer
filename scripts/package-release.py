"""Prepare local release assets. Run with Python 3.11+ from any directory."""
import argparse
import gzip
import hashlib
import json
import io
import re
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "dist/release-sources"
LOCK = json.loads((ROOT / "release/sources.json").read_text())
WEBKIT = LOCK["webkit"]
SOURCE_FILES = [".agents/skills/uncontainer", ".github/workflows", "src", "tests", "probes", "benchmarks", "scripts", "release", "registry/build.py", "registry/wrangler.jsonc", "licenses",
                "README.md", "CHANGELOG.md", "LICENSE", "THIRD-PARTY.md", "package.json", "bun.lock",
                "tsconfig.json", "install.sh", ".gitignore", ".prettierignore"]


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def require_hash(path, expected):
    if digest(path) != expected:
        raise ValueError(f"Unexpected SHA-256 for {path}")


def download(source):
    path = CACHE / source["file"]
    if not path.exists():
        with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
            part = Path(tmp) / path.name
            subprocess.run(["curl", "--fail", "--location", "--retry", "2", "--output",
                            part, source["url"]], check=True)
            require_hash(part, source["sha256"])
            part.replace(path)
    else:
        require_hash(path, source["sha256"])
    return path


def archive_webkit(checkout, destination):
    rev = WEBKIT["commit"]
    if checkout is None:
        checkout = CACHE / "webkit-git"
        if not (checkout / ".git").exists():
            subprocess.run(["git", "init", "-q", checkout], check=True)
            subprocess.run(["git", "-C", checkout, "remote", "add", "origin", WEBKIT["url"]], check=True)
        git = ["git", "-C", str(checkout)]
        subprocess.run([*git, "config", "remote.origin.promisor", "true"], check=True)
        subprocess.run([*git, "config", "remote.origin.partialclonefilter", "blob:none"], check=True)
        subprocess.run([*git, "fetch", "--depth=1", "--filter=blob:none", "origin", rev], check=True)
        subprocess.run([*git, "sparse-checkout", "set", "--cone", *WEBKIT["directories"]], check=True)
        subprocess.run([*git, "checkout", "--quiet", "--detach", rev], check=True)
    git = ["git", "-C", str(checkout)]
    listing = subprocess.check_output([*git, "ls-tree", rev], text=True)
    paths = [line.split("\t", 1)[1] for line in listing.splitlines() if " blob " in line]
    paths.extend(WEBKIT["directories"])
    # git archive can prefetch blobs outside the requested paths in a partial clone.
    tree = subprocess.check_output([*git, "ls-tree", "-rz", rev, "--", *paths])
    with destination.open("wb") as raw, gzip.GzipFile(filename="", fileobj=raw, mode="wb", mtime=0, compresslevel=1) as out:
        with tarfile.open(fileobj=out, mode="w|") as archive, subprocess.Popen(
            [*git, "cat-file", "--batch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE
        ) as blobs:
            for entry in tree.split(b"\0"):
                if not entry:
                    continue
                metadata, name = entry.split(b"\t", 1)
                mode, kind, oid = metadata.split()
                if kind != b"blob":
                    raise ValueError(f"Unsupported WebKit entry: {name!r}")
                blobs.stdin.write(oid + b"\n")
                blobs.stdin.flush()
                actual, kind, size = blobs.stdout.readline().split()
                if actual != oid or kind != b"blob":
                    raise ValueError(f"Missing WebKit blob: {oid!r}")
                data = blobs.stdout.read(int(size))
                if len(data) != int(size) or blobs.stdout.read(1) != b"\n":
                    raise ValueError(f"Incomplete WebKit blob: {oid!r}")
                item = tarfile.TarInfo(f"WebKit-{rev}/{name.decode()}")
                item.mode = int(mode, 8) & 0o777
                if mode == b"120000":
                    item.type = tarfile.SYMTYPE
                    item.linkname = data.decode()
                    archive.addfile(item)
                else:
                    item.size = len(data)
                    archive.addfile(item, io.BytesIO(data))
            blobs.stdin.close()
            if blobs.wait():
                raise RuntimeError("Could not read the pinned WebKit sources")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "dist/release")
    parser.add_argument("--webkit-checkout", type=Path, help="Reuse a local Git checkout containing the pinned commit")
    parser.add_argument("--release-tag", help="Pin the downloadable installer to this CLI release")
    options = parser.parse_args()
    if options.release_tag and not re.fullmatch(r"v[0-9][A-Za-z0-9._-]*", options.release_tag):
        parser.error("Invalid release tag")
    output = options.output.resolve()
    if output.exists():
        parser.error(f"{output} exists; choose a fresh --output directory")
    if subprocess.check_output(["bun", "--revision"], text=True).strip() != LOCK["bunRevision"]:
        parser.error(f"Use Bun {LOCK['bunRevision']} to match the release sources")
    CACHE.mkdir(parents=True, exist_ok=True)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        stage = Path(tmp) / "assets"
        stage.mkdir()
        sources = Path(tmp) / "uncontainer"
        sources.mkdir()
        for name in SOURCE_FILES:
            source = ROOT / name
            if source.is_dir():
                shutil.copytree(source, sources / name, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
            else:
                (sources / name).parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, sources / name)
        if options.release_tag:
            (sources / "src/version.ts").write_text(f'export const version = {json.dumps(options.release_tag)};\n')
        with tarfile.open(stage / "uncontainer-source.tar.gz", "w:gz") as archive:
            archive.add(sources, arcname="uncontainer")
        for source in LOCK["archives"]:
            cached = download(source)
            shutil.copyfile(cached, stage / cached.name)
        archive_webkit(options.webkit_checkout, stage / "webkit.tar.gz")
        subprocess.run(["bun", "install", "--frozen-lockfile"], cwd=sources, check=True)
        deps = sources / "node_modules/unkernel"
        if json.loads((deps / "package.json").read_text())["version"] != LOCK["unkernelVersion"]:
            raise ValueError("Update release/sources.json and notices for the new unkernel version")
        require_hash(deps / "dist/unkernel.wasm", LOCK["kernelSHA256"])
        for notice in ["LICENSE", "LICENSE-MIT", "THIRD-PARTY.md"]:
            require_hash(sources / "licenses/unkernel" / notice, digest(deps / notice))
        for target in ["darwin-arm64", "linux-arm64"]:
            name = f"uncontainer-{target}"
            binary = Path(tmp) / name
            subprocess.run(["bun", "run", "build:bin", f"--target=bun-{target}", "--outfile", binary],
                           cwd=sources, check=True)
            with tarfile.open(stage / f"{name}.tar.gz", "w:gz") as archive:
                archive.add(binary, arcname=f"{name}/uncontainer")
                for file in ["LICENSE", "README.md", "CHANGELOG.md", "THIRD-PARTY.md", "licenses", "release",
                             ".agents/skills/uncontainer"]:
                    archive.add(sources / file, arcname=f"{name}/{file}")
        installer = (ROOT / "install.sh").read_text()
        if options.release_tag:
            installer = installer.replace("releases/latest/download", f"releases/download/{options.release_tag}")
        (stage / "install.sh").write_text(installer)
        (stage / "SHA256SUMS").write_text("".join(f"{digest(path)}  {path.name}\n" for path in sorted(stage.iterdir())))
        stage.rename(output)
    print(output)


if __name__ == "__main__":
    main()
