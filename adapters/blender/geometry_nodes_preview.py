"""A Blender that keeps one family's node trees built, for previews (docs/geometry-nodes.md#a-preview-session).

  blender --background --factory-startup --quiet --python-exit-code 1 \
    --python geometry_nodes_preview.py -- <port> <token>

An ordinary run (geometry_nodes.py through script_runner.py) builds the core's blocks and the group's family for every
request, which is nearly all of its time (Town House: 32 s of 32.2 s). This process builds them once and then answers
requests from the trees it holds. It connects to the preview session on 127.0.0.1:<port>, sends <token> and takes JSON
lines, one request at a time:

- `{"id", "op": "build", "family", "sources"}`: load the runner (`script`), the interchange, the core and the family
  module from the files `sources` names, each checked against its SHA-256, and call the runner's own `build_library`.
  A process builds once: an edited module has another SHA-256, and the session starts another process for it.
- `{"id", "op": "run", "cwd", "arguments", "inputs", "output"}`: call the runner's own `run` with the ordinary run's
  `arguments` and input paths, in `cwd`, and write the ordinary run's bundle (geometry-nodes-run-bundle-v1) to `output`.

So the state a request runs in is the ordinary run's: a factory-startup Blender holding the core's blocks and one
family. To keep it that, everything a request creates (wrapper trees, host objects, imported inputs, materials) is
removed after it; the reply's `dataBlocks` counts what Blender then holds, which must never grow.

Replies are `{"id", "ok": true, ...}` or `{"id", "ok": false, "error"}`. A failed run leaves the trees usable; a failed
build does not, and the session ends the process.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import socket
import sys
import time
import traceback
from pathlib import Path

import bpy

PROTOCOL = "asset-tooling-geometry-preview-v1"


def load(name: str, source: dict) -> dict:
    """A module's namespace from the file `source` names, as script_runner.py's verified loader gives it: the bytes
    read here are the ones checked and executed."""
    path = Path(source["path"])
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != source["sha256"]:
        raise ValueError(f"{path.name} changed while the preview was being prepared; run it again")
    spec = importlib.util.spec_from_file_location(f"asset_tooling_input_{name}", path)
    module = importlib.util.module_from_spec(spec)
    exec(compile(data, spec.origin, "exec", dont_inherit=True), module.__dict__)
    return module.__dict__


class Inputs(dict):
    """What the runner reads its inputs from: a file path by input name, and the library's modules by `load_source`."""

    def __init__(self, paths, modules):
        super().__init__(paths)
        self._modules = modules

    def load_source(self, name: str):
        if name not in self._modules:
            raise ValueError(f"undeclared Python input '{name}'")
        return self._modules[name]


def is_id_collection(prop) -> bool:
    fixed = getattr(prop, "fixed_type", None)
    while fixed is not None:
        if fixed.identifier == "ID":
            return True
        fixed = fixed.base
    return False


def data_blocks():
    """Every data block Blender holds, by its session identifier."""
    blocks = {}
    for prop in bpy.data.bl_rna.properties:
        if prop.type == "COLLECTION" and is_id_collection(prop):
            for block in getattr(bpy.data, prop.identifier):
                blocks[block.session_uid] = block
    return blocks


def timed(function, spent: dict, kind: str):
    def call(*arguments, **named):
        started = time.perf_counter()
        try:
            return function(*arguments, **named)
        finally:
            spent[kind] += time.perf_counter() - started

    return call


class Family:
    """One family's built trees and the modules that built them."""

    def __init__(self, request: dict):
        sources = request["sources"]
        name = request["family"]
        self.runner = load("script", sources["script"])
        self.interchange = load("interchange", sources["interchange"])
        self.modules = {"core": load("core", sources["core"]), f"family.{name}": load(f"family.{name}", sources[f"family.{name}"])}
        started = time.perf_counter()
        self.library, self.trees, self.roles, self.families = self.runner["build_library"](Inputs({}, self.modules), [name])
        self.seconds = time.perf_counter() - started
        self.name = name

    def run(self, request: dict) -> dict:
        arguments = request["arguments"]
        if arguments.get("families") != [self.name]:
            raise ValueError(f"this Blender holds the family {self.name}, not {arguments.get('families')}")
        home = os.getcwd()
        before = data_blocks()
        # The runner calls the interchange through this table, so the same functions run, with their seconds counted.
        spent = {"read": 0.0, "write": 0.0}
        interchange = dict(self.interchange)
        for name in ("read_geometry", "read_material", "write_geometry", "write_material"):
            interchange[name] = timed(self.interchange[name], spent, name.split("_")[0])
        started = time.perf_counter()
        try:
            os.chdir(request["cwd"])
            bundle, summaries = self.runner["run"](
                arguments, Inputs(request["inputs"], self.modules), self.library, interchange, self.trees, self.roles, self.families,
            )
            packing = time.perf_counter()
            document = {"schema": self.runner["BUNDLE_SCHEMA"], "group": arguments["group"], "outputs": bundle}
            with open(request["output"], "wb") as handle:
                handle.write(json.dumps(document, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf8") + b"\n")
            ended = time.perf_counter()
            spent["write"] += ended - packing
        finally:
            os.chdir(home)
            created = [block for uid, block in data_blocks().items() if uid not in before]
            if created:
                bpy.data.batch_remove(created)
        return {
            "summaries": summaries, "removed": len(created), "dataBlocks": len(data_blocks()),
            # Reading the inputs, evaluating the group (the rest of the run), writing the outputs and the bundle.
            "readSeconds": round(spent["read"], 4), "evaluateSeconds": round(ended - started - spent["read"] - spent["write"], 4),
            "writeSeconds": round(spent["write"], 4),
        }


def serve(port: int, token: str) -> None:
    connection = socket.create_connection(("127.0.0.1", port))
    stream = connection.makefile("rwb")

    def send(value: dict) -> None:
        stream.write(json.dumps(value, separators=(",", ":")).encode("utf8") + b"\n")
        stream.flush()

    send({"protocol": PROTOCOL, "token": token, "pid": os.getpid(), "blender": ".".join(str(part) for part in bpy.app.version)})
    family = None
    for line in stream:
        if not line.strip():
            continue
        request = json.loads(line)
        try:
            if request["op"] == "build":
                if family is not None:
                    raise ValueError(f"this Blender already holds the family {family.name}")
                family = Family(request)
                nodes = sum(len(tree.nodes) for tree in bpy.data.node_groups)
                reply = {"family": family.name, "groups": sorted(name for name, role in family.roles.items() if role == "group"), "seconds": round(family.seconds, 3), "nodes": nodes, "dataBlocks": len(data_blocks())}
            elif request["op"] == "run":
                if family is None:
                    raise ValueError("this Blender has built no family yet")
                reply = family.run(request)
            else:
                raise ValueError(f"unknown op {request['op']!r}")
            send({"id": request["id"], "ok": True, **reply})
        except BaseException as error:  # noqa: BLE001 - a failing request fails itself, never the process
            if isinstance(error, (KeyboardInterrupt, SystemExit)):
                raise
            send({"id": request["id"], "ok": False, "error": str(error) or type(error).__name__, "trace": traceback.format_exc()[-4000:]})


def end_with_parent() -> None:
    """On Linux the kernel ends this process with the one that started it, also when that one was killed."""
    if sys.platform == "linux":
        import ctypes
        import signal

        ctypes.CDLL(None).prctl(1, signal.SIGKILL)  # PR_SET_PDEATHSIG


def main() -> None:
    arguments = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if len(arguments) != 2 or not arguments[0].isdigit():
        print("usage: geometry_nodes_preview.py -- <port> <token>", file=sys.stderr)
        sys.stderr.flush()
        os._exit(2)
    end_with_parent()
    serve(int(arguments[0]), arguments[1])
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(0)


try:
    main()
except BaseException:  # noqa: BLE001 - a broken connection ends this process, which the session replaces
    traceback.print_exc()
    sys.stderr.flush()
    os._exit(1)
