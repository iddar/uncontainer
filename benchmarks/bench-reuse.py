"""Run with python3 bench-reuse.py on macOS with Bun installed."""
from contextlib import ExitStack, contextmanager
import json
from pathlib import Path
import statistics
import subprocess
import tempfile
import time

WORKER = Path(__file__).with_name("bench-reuse.ts").resolve()
COMMAND = ["sh", "-ec", 'test "$(wc -c <input)" -eq 65536']
SLEEPER = ["sh", "-ec", "echo RUNNING; sleep 1"]


@contextmanager
def worker(directory):
    with subprocess.Popen(["bun", WORKER], cwd=directory, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, text=True) as process:
        try:
            yield process
        finally:
            process.stdin.close()
            if process.wait(timeout=20):
                raise RuntimeError("Worker failed")


def submit(process, commands):
    process.stdin.write(json.dumps(commands) + "\n")
    process.stdin.flush()


def expect(process, message):
    line = process.stdout.readline().strip()
    if line != message:
        raise RuntimeError(f"Expected {message!r}, got {line!r}")


def rss(processes):
    pids = ",".join(str(process.pid) for process in processes)
    values = subprocess.check_output(["ps", "-o", "rss=", "-p", pids], text=True).split()
    assert len(values) == len(processes)
    return sum(map(int, values)) / 1024


def series(directory, reuse):
    times = []
    start = time.perf_counter()
    with ExitStack() as stack:
        for i in range(4):
            tick = time.perf_counter()
            with ExitStack() as command:
                if not reuse or i == 0:
                    process = (stack if reuse else command).enter_context(worker(directory))
                submit(process, [COMMAND])
                expect(process, "DONE")
                times.append(1000 * (time.perf_counter() - tick))
                resident = rss([process])
    return times, 1000 * (time.perf_counter() - start), resident


def concurrent(directory, reuse):
    with ExitStack() as stack:
        workers = [stack.enter_context(worker(directory)) for _ in range(1 if reuse else 4)]
        for process in workers:
            submit(process, [SLEEPER] * (4 if reuse else 1))
        for process in workers:
            for _ in range(4 if reuse else 1):
                expect(process, "RUNNING")
        resident = rss(workers)
        for process in workers:
            expect(process, "DONE")
        return resident


with tempfile.TemporaryDirectory() as directory:
    root = Path(directory)
    (root / "input").write_bytes(bytes(65536))
    with worker(directory) as proc:
        for shell in ["echo ok > marker", 'test "$(cat marker)" = ok']:
            submit(proc, [["sh", "-ec", shell]])
            expect(proc, "DONE")
    assert not (root / "marker").exists()
    with worker(directory) as proc:
        submit(proc, [["test", "!", "-e", "marker"]])
        expect(proc, "DONE")
    results = {False: [], True: []}
    for iteration in range(6):
        for reuse in (bool(iteration % 2), not bool(iteration % 2)):
            times, total, resident = series(directory, reuse)
            parallel = concurrent(directory, reuse)
            if iteration:
                results[reuse].append([times[0], *times[1:], total, resident, parallel])
    print("median: cmd1..4 ms, total ms, after cmd4 MiB, four active MiB")
    for reuse, rows in results.items():
        print("reuse" if reuse else "fresh", [round(statistics.median(col), 1) for col in zip(*rows)])
