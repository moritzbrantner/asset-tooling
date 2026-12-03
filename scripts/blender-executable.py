#!/usr/bin/env python3
"""Print the managed stable Blender entry point, including before first setup.
The installer switches this link only after verifying the selected archive.
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
print(ROOT / ".artifacts/toolchain/blender/current")
