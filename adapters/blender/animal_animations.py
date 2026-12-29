"""The animal animation kit (docs/animal-animations.md): one animal with its whole set of clips as one GLB.

The declared Python inputs: ``rig`` (animal_rig.py: the skeleton profiles, the constraint layer, the bake of clips), ``clips``
(animal_clips.py: gaits, standing and grazing), ``behaviours`` (animal_behaviours.py: everything else an animal does), ``bodies`` (animal_bodies.py: CC0 meshes on a profile), ``birds`` (animal_birds.py),
``skins`` (animal_skins.py: the game meshes laid over them),
``species`` (animal_species.py: the animals and their coats) and ``bake`` (skinned_bake.py). ``gaits`` is animal-gaits.json, and
``source`` the CC0 model of an animal that has one. The observations are what the build checks and catalogues
(src/animal-animations.ts).
"""
import json
from types import SimpleNamespace

import bpy

MODULES = ("rig", "clips", "behaviours", "bodies", "birds", "skins", "species", "bake")


def validate(p, inputs):
    if type(p) is not dict or set(p) != {"schemaVersion", "animal", "textureSize", "bakeSamples"} or p["schemaVersion"] != 1:
        raise ValueError("animal_animations takes schemaVersion 1, an animal, textureSize and bakeSamples")
    if not {*MODULES, "gaits"} <= set(inputs) or set(inputs) - {*MODULES, "gaits", "source"}:
        raise ValueError(f"animal_animations takes the inputs {[*MODULES, 'gaits']} and source")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    loaded = {name: inputs.load_source(name) for name in MODULES}
    names = SimpleNamespace(**{name: SimpleNamespace(**module) for name, module in loaded.items()})
    with open(inputs["gaits"], encoding="utf8") as file:
        names.behaviours.bind(names.rig, names.clips)
        names.clips.bind(names.rig, json.load(file), names.behaviours)
    names.bodies.bind(names.rig, names.bake)
    names.birds.bind(names.rig, names.bake, names.bodies)
    names.skins.bind(names.rig, names.bake, names.bodies)
    names.species.bind(names.rig, names.bake, names.bodies, names.clips, names.birds, names.skins)
    animal = arguments["animal"]
    spec = names.species.SPECIES.get(animal)
    if spec is None or ("source" in spec) != ("source" in inputs):
        raise ValueError(f"no animal {animal!r}, or its source input is missing or unwanted")
    made = names.species.make(animal, inputs["source"] if "source" in inputs else None, arguments["textureSize"], arguments["bakeSamples"])
    names.species.export(output_path)
    return {"recipe": "animal-animations-v1", "sampleRate": names.rig.RATE, **made}
