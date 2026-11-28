"""Collect matching Debian and embedded library sources for an image release (Python 3.11+)."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[3]
RECIPE = Path(__file__).resolve().parent
DEST = Path(sys.argv[1]).resolve()
CACHE = ROOT / "dist" / "image-source-cache"


def digest(path, algo):
    with path.open("rb") as f:
        return hashlib.file_digest(f, algo).hexdigest()


def download(path, url):
    subprocess.run(["curl", "-fsSL", "--retry", "4", "--retry-all-errors",
                    "--connect-timeout", "30", "-o", path, url], check=True)


def collect(key):
    pkg, version = key
    directory = CACHE / pkg / version
    directory.mkdir(parents=True, exist_ok=True)
    # snapshot's immutable file IDs are SHA-1. Also check Debian's SHA-256
    # for the source payloads in the .dsc supplied with each package.
    uri = f"https://snapshot.debian.org/mr/package/{quote(pkg)}/{quote(version, safe='')}/srcfiles?fileinfo=1"
    meta = directory / "index.json"
    if not meta.exists():
        download(meta.with_suffix(".tmp"), uri)
        meta.with_suffix(".tmp").replace(meta)
    data = json.loads(meta.read_text())
    blobs = {r["hash"]: data["fileinfo"][r["hash"]] for r in data["result"]}

    def fetch_blob(h, name):
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9~_.+%:-]*", name) or not re.fullmatch(r"[a-f0-9]{40}", h):
            raise ValueError(f"Invalid snapshot file in {pkg} {version}")
        path = directory / name
        if not path.exists() or digest(path, "sha1") != h:
            tmp = directory / (name + ".part")
            download(tmp, f"https://snapshot.debian.org/file/{h}")
            if tmp.stat().st_size != blobs[h][0]["size"] or digest(tmp, "sha1") != h:
                raise ValueError(f"Snapshot verification failed for {name}")
            tmp.replace(path)
        return path

    dsc_name = f"{pkg}_{version.split(':')[-1]}.dsc"
    dsc_hash, = [h for h, rows in blobs.items() if any(r["name"] == dsc_name for r in rows)]
    dsc = fetch_blob(dsc_hash, dsc_name)
    control = dsc.read_text()
    checksums = re.search(r"(?m)^Checksums-Sha256:\n((?: [^\n]+\n)+)", control)
    if not checksums:
        raise ValueError(f"Missing SHA-256 in {dsc}")
    files = [dsc]
    for row in checksums[1].splitlines():
        sha, size, name = row.split()
        # Identical upstream tarballs can have different names across Debian
        # packages. Keep the exact name required by this signed .dsc.
        h, = [h for h, rows in blobs.items() if any(r["name"] == name for r in rows)]
        path = fetch_blob(h, name)
        if path.stat().st_size != int(size) or digest(path, "sha256") != sha:
            raise ValueError(f"Source verification failed for {name}")
        files.append(path)
    return files


def packages():
    packages = set()
    for row in (DEST / "debian-packages.tsv").read_text().splitlines():
        _, _, pkg, version = row.split("\t")
        packages.add((pkg, version))
    for row in (DEST / "linked-sources.txt").read_text().splitlines():
        for name in row.split(","):
            if not name.strip():
                continue
            m = re.fullmatch(r"\s*([\w.+-]+)\s*\(=\s*([^ )/]+)\)\s*", name)
            if not m:
                raise ValueError(f"Unsupported linked source: {name}")
            packages.add(m.groups())
    return sorted(packages)


def main():
    with tempfile.TemporaryDirectory(dir=DEST.parent) as temp:
        stage = Path(temp)
        with ThreadPoolExecutor(max_workers=6) as pool:
            keys = packages()
            for (pkg, version), files in zip(keys, pool.map(collect, keys), strict=True):
                out = stage / "debian" / pkg / version
                out.mkdir(parents=True)
                for path in files:
                    (out / path.name).hardlink_to(path)
        upstream = next(x for x in json.loads((ROOT / "release/sources.json").read_text())["archives"]
                        if x["file"] == "unkernel.tar.gz")
        src = stage / upstream["file"]
        download(src, upstream["url"])
        if digest(src, "sha256") != upstream["sha256"]:
            raise ValueError("unKernel source verification failed")
        shutil.copytree(RECIPE, stage / "recipe", ignore=shutil.ignore_patterns("__pycache__"))
        shutil.copy(ROOT / ".github/workflows/guest-image.yml", stage)
        shutil.copy(ROOT / "release/sources.json", stage)
        shutil.copy(ROOT / "LICENSE", stage)
        shutil.copytree(ROOT / "licenses/unkernel", stage / "licenses" / "unkernel")
        shutil.copy(DEST / "debian-packages.tsv", stage)
        shutil.copy(DEST / "linked-sources.txt", stage)
        # The payloads are already compressed. Split below GitHub's per-asset limit.
        with subprocess.Popen(["tar", "-C", stage, "-cf", "-", "."], stdout=subprocess.PIPE,
                              env={**os.environ, "COPYFILE_DISABLE": "1"}) as tar:
            subprocess.run(["split", "-b", "1024m", "-", str(DEST / "debian-docker-sources.tar.part-")],
                           stdin=tar.stdout, check=True)
            tar.stdout.close()
            if tar.wait():
                raise RuntimeError("Failed to archive corresponding sources")


if __name__ == "__main__":
    main()
