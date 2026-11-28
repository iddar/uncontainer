"""macOS: python3 bench-node-copies.py /path/to/linux-arm64/bin/node"""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

CLI = Path(__file__).resolve().parents[1] / "src" / "cli.ts"
CACHE = Path(os.environ.get("UNKERNEL_CACHE_DIR") or
             Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "unkernel")
APP = """
const fs = require('node:fs');
const crypto = require('node:crypto');
const id = process.argv[2];
const file = 'build-' + id + '.bin';
const data = crypto.randomBytes(8 * 1024 * 1024);
fs.writeFileSync(file, data, { flag: 'wx' });
if (!fs.readFileSync(file).equals(data)) throw new Error('corrupt output');
console.log('READY', id, process.version, fs.statSync(file).size);
setTimeout(() => console.log('DONE', id), Number(process.argv[3]));
"""


def snapshot(directory):
    files = {}
    for path in sorted(directory.rglob('*')):
        stat = path.lstat()
        digest = hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else None
        files[str(path.relative_to(directory))] = (stat.st_size, stat.st_blocks, digest)
    return files


def run_batch(project, scratch, rounds, count, hold_ms):
    jobs = []
    peak_kib = 0
    deadline = time.monotonic() + 120
    try:
        for index in range(count):
            tag = f'{rounds}-{index}'
            p = subprocess.Popen(["bun", CLI, 'run', '--', './node', 'app.cjs', tag, str(hold_ms)],
                                 cwd=project, env={**os.environ, 'TMPDIR': str(scratch)},
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                 start_new_session=True)
            jobs.append((tag, p))
        while any(p.poll() is None for _, p in jobs):
            if time.monotonic() > deadline:
                raise TimeoutError('Node batch exceeded 120 seconds')
            # Each Bun process contains a guest kernel and its Node process.
            sample = subprocess.run(['ps', '-o', 'rss=', '-p',
                                     ','.join(str(p.pid) for _, p in jobs)],
                                    capture_output=True, text=True, check=False)
            peak_kib = max(peak_kib, sum(map(int, sample.stdout.split())))
            time.sleep(0.05)
        for tag, p in jobs:
            out, err = p.communicate()
            lines = out.splitlines()
            if (p.returncode or len(lines) != 2 or not lines[0].startswith(f'READY {tag} v')
                    or not lines[0].endswith(' 8388608') or lines[1] != f'DONE {tag}'):
                raise RuntimeError((tag, p.returncode, out, err))
            if subprocess.run(['pgrep', '-g', str(p.pid)], stdout=subprocess.DEVNULL).returncode != 1:
                raise RuntimeError(f'Remaining process group {p.pid}')
        return peak_kib / 1024
    finally:
        for _, p in jobs:
            if p.poll() is None:
                p.kill()
                p.wait()


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    project = root / 'project'
    scratch = root / 'tmp'
    project.mkdir()
    scratch.mkdir()
    shutil.copy2(sys.argv[1], project / 'node')
    (project / 'app.cjs').write_text(APP)
    print('single run RSS (MiB):', round(run_batch(project, scratch, 0, 1, 200)), flush=True)
    baseline = [snapshot(folder) for folder in (project, scratch, CACHE)]
    for batch in range(1, 6):
        peak = run_batch(project, scratch, batch, 5, 3500)
        for folder, expected in zip((project, scratch, CACHE), baseline):
            if snapshot(folder) != expected:
                raise RuntimeError(f'File content or allocation changed: {folder}')
        print(f'batch {batch}: {peak:.0f} MiB peak RSS; disk unchanged', flush=True)
