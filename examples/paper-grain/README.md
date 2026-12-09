# Paper grain without 3D

Run `bun examples/paper-grain/build.ts`, then `python3 examples/paper-grain/review.py` (Pillow and DejaVu Sans required for inspection). Paths resolve from the scripts, so invoking them from another working directory produces the same outputs. Generation uses the [procedural `paper` family](../../docs/procedural-materials.md#generators) and the declared FFmpeg PNG codec; it never invokes Blender, a mesh processor or a model service.

The three shipped paper presets (`paper.fine`, `paper.coarse`, `paper.fibres`) keep one seed and a restrained warm colour while changing grain, mottle and fibres. Each also supplies a cool recolour, which changes the colour parameter only, compared with an independent cold build. Only colour is stored; the grain is a generated appearance, not physical fibre or displacement evidence.

Six opaque, repeatable PNGs export through the existing static bundle profile, retaining their preset, its SHA-256, the original canonical image refs and encoder identities on the same content bytes. The example verifies the cold package and reads every PNG through the public bundle API after deleting its object store. Individual PNGs need no atlas or 3D runtime.

The independent inspector verifies pins and every decoded RGBA byte, then displays actual repeated tiles behind text. This is a producer text fixture, not adoption or theme approval in UI, a puzzle game or Flat Stories. Consumer repositories remain read-only; #131's real consumer acceptance stays open. Outputs and screenshots under `.artifacts/paper-grain` are disposable. Repeat runs reconcile unchanged files; inspection failures remove stale preview evidence.
