#!/usr/bin/env python3
"""Print the managed Blender executable or installation directory for this host."""
import argparse
import sys
from pathlib import Path

sys.dont_write_bytecode = True
from blender_release import managed_blender

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--install-directory", action="store_true")
args = parser.parse_args()
try:
    _, destination, executable = managed_blender(ROOT)
except (OSError, ValueError, KeyError) as error:
    parser.exit(1, f"{error}\n")
print(destination if args.install_directory else executable)
