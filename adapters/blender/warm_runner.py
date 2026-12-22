"""A warm Blender for the recipe server (asset-tooling#1067, docs/recipe-server.md).

  blender --background --factory-startup --quiet --python-exit-code 1 \
    --python warm_runner.py -- <port> <token>

Connects to the recipe server on 127.0.0.1:<port>, sends <token> and then runs requests one at a time, each a JSON
line `{"id", "cwd", "runner", "runnerSha256", "arguments"}`. A request runs the external.blender.script@1 runner
(script_runner.py) exactly as a cold launch runs it:

  blender --background --factory-startup --quiet --python-exit-code 1 --python <runner> -- <arguments>

so `arguments` is `["probe"]` or `["generate", <request>, <output>, <observations>]`. The runner's bytes are read from
disk and checked against `runnerSha256` for every request; the recipe and its inputs are checked by the runner itself
against the spec, so an edited recipe is always the one that runs, never a cached module.

Isolation, so that a warm run's output is the cold run's:
- Blender is restored to its --factory-startup state before every run (wm.read_factory_settings: a fresh startup
  scene, the default preferences and add-ons), so no data block, name or setting of an earlier run remains;
- the runner runs as `__main__` in a fresh namespace with the cold launch's sys.argv, in the request's working
  directory; the working directory, sys.argv, sys.path, os.environ and the standard streams are put back after it;
- the runner ends a cold process with os._exit; here that exit is turned into the run's exit status instead.

The reply is `{"id", "status", "stdout", "stderr", "seconds"}`: the runner's exit status and what it printed.
"""

from __future__ import annotations

import builtins
import hashlib
import io
import json
import os
import socket
import sys
import time
import traceback
from pathlib import Path

import bpy

PROTOCOL = "asset-tooling-warm-blender-v1"
# The arguments a cold launch gives Blender before `--python <runner>` (src/blender-script-backend.ts).
LAUNCHER = ["--background", "--factory-startup", "--quiet", "--python-exit-code", "1", "--python"]


class RunnerExit(SystemExit):
    """The runner's os._exit(status), raised instead of ending the process. A SystemExit, so the runner's own
    `except SystemExit: raise` passes it through untouched."""


def _exit(status: int) -> None:
    raise RunnerExit(status)


def run(request: dict) -> dict:
    runner = Path(request["runner"])
    source = runner.read_bytes()
    if hashlib.sha256(source).hexdigest() != request["runnerSha256"]:
        return {"id": request["id"], "status": 1, "stdout": "", "stderr": f"{runner} changed: its SHA-256 is not {request['runnerSha256']}", "seconds": 0}
    code = compile(source, str(runner), "exec", dont_inherit=True)
    started = time.perf_counter()
    # A cold launch starts from --factory-startup: restore exactly that before every run.
    bpy.ops.wm.read_factory_settings(use_empty=False)
    saved = (os.getcwd(), sys.argv, sys.path, sys.path[:], dict(os.environ), sys.stdout, sys.stderr, os._exit)
    stdout, stderr = io.StringIO(), io.StringIO()
    status = 0
    try:
        os.chdir(request["cwd"])
        sys.argv = [bpy.app.binary_path, *LAUNCHER, str(runner), "--", *request["arguments"]]
        sys.stdout, sys.stderr = stdout, stderr
        os._exit = _exit
        exec(code, {"__name__": "__main__", "__file__": str(runner), "__builtins__": builtins})
    except RunnerExit as stop:
        status = stop.code if isinstance(stop.code, int) else 1
    except SystemExit as stop:
        status = stop.code if isinstance(stop.code, int) else (0 if stop.code is None else 1)
    except BaseException:  # noqa: BLE001 - a failing run fails its request, never the warm process
        traceback.print_exc(file=stderr)
        status = 1
    finally:
        cwd, argv, search, entries, environment, out, err, exit_ = saved
        os._exit = exit_
        sys.stdout, sys.stderr = out, err
        sys.argv = argv
        sys.path = search
        sys.path[:] = entries
        for name in [name for name in os.environ if name not in environment]:
            del os.environ[name]
        for name, value in environment.items():
            if os.environ.get(name) != value:
                os.environ[name] = value
        os.chdir(cwd)
    return {
        "id": request["id"], "status": status, "stdout": stdout.getvalue(), "stderr": stderr.getvalue(),
        "seconds": round(time.perf_counter() - started, 3),
    }


def serve(port: int, token: str) -> None:
    connection = socket.create_connection(("127.0.0.1", port))
    stream = connection.makefile("rwb")

    def send(value: dict) -> None:
        stream.write(json.dumps(value, separators=(",", ":")).encode("utf8") + b"\n")
        stream.flush()

    send({"protocol": PROTOCOL, "token": token, "pid": os.getpid(), "blender": ".".join(str(part) for part in bpy.app.version)})
    for line in stream:
        if not line.strip():
            continue
        request = json.loads(line)
        send(run(request))


def end_with_parent() -> None:
    """On Linux the kernel ends this process with the one that started it, also in the middle of a run and when that one
    was killed. Elsewhere the closed connection ends it, once the run is done."""
    if sys.platform == "linux":
        import ctypes
        import signal

        ctypes.CDLL(None).prctl(1, signal.SIGKILL)  # PR_SET_PDEATHSIG


def main() -> None:
    arguments = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if len(arguments) != 2 or not arguments[0].isdigit():
        print("usage: warm_runner.py -- <port> <token>", file=sys.stderr)
        sys.stderr.flush()
        os._exit(2)
    end_with_parent()
    serve(int(arguments[0]), arguments[1])
    # The server closed the connection: leave without Blender's exit banner.
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(0)


try:
    main()
except BaseException:  # noqa: BLE001 - a broken connection ends this process, which the server replaces
    traceback.print_exc()
    sys.stderr.flush()
    os._exit(1)
