"""Locate the current managed Blender release alongside earlier installations."""

import json
import platform
import re
import sys
from pathlib import Path


def managed_blender(root: Path) -> tuple[str, Path, Path]:
    manifest = json.loads((root / "adapters/blender/release.json").read_text(encoding="utf8"))
    version = manifest["version"]
    if not isinstance(version, str) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("Managed Blender must declare an exact release version")
    machine = platform.machine().lower()
    arch = {"x86_64": "x64", "amd64": "x64", "aarch64": "arm64"}.get(machine, machine)
    platform_key = f"{sys.platform}-{arch}"
    release = manifest["releases"].get(platform_key)
    if release is None:
        raise ValueError(f"No managed Blender release for {platform_key}")
    artifacts = root / ".artifacts"
    toolchain = artifacts / "toolchain"
    blender = toolchain / "blender"
    destination = blender / version
    for managed_path in (artifacts, toolchain, blender, destination):
        if managed_path.is_symlink():
            raise ValueError(f"Refusing to use symlinked managed tool path: {managed_path}")
    return version, destination, destination / release["executable"]
