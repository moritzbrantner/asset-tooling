// Periodic value noise. Stretch the frequency along U for vertical rain tracks.
function noise(u: number, v: number, width: number, height = width) {
  const x = u * width, y = v * height;
  const smooth = (f: number) => f * f * (3 - 2 * f);
  const a = smooth(fract(x)), b = smooth(fract(y));
  const cell = (i: number, j: number) => fract(Math.sin(
    ((Math.floor(x) + i) % width) * 127.1 + ((Math.floor(y) + j) % height) * 311.7 + width
  ) * 43758.5453) - .5;
  return (cell(0, 0) * (1 - a) + cell(1, 0) * a) * (1 - b) + (cell(0, 1) * (1 - a) + cell(1, 1) * a) * b;
}
const tau = Math.PI * 2;
const byte = (value: number) => Math.round(Math.max(0, Math.min(255, value)));
const fract = (value: number) => value - Math.floor(value);

// Orthogonal patina controls, shared by every stock family. The legacy finish
// stays byte-compatible until a project opts into a layer.
export const layerKeys = ["rain", "soot", "wear", "oxidation", "scratches", "trim", "warning"] as const;
type Layer = typeof layerKeys[number];
type Layers = Record<Layer, number>;
export type FinishOptions = { weather?: number; layers?: Partial<Layers> };

export function finishLayers(options: FinishOptions) {
  if (options.layers === undefined) return;
  if (!options.layers || typeof options.layers !== "object" || Array.isArray(options.layers))
    throw new Error("Expected finish layers");
  const values = Object.fromEntries(layerKeys.map(key => [key, 0])) as Layers;
  for (const [name, strength] of Object.entries(options.layers)) {
    if (!Object.hasOwn(values, name) || typeof strength !== "number" || !Number.isFinite(strength) || strength < 0 || strength > 1)
      throw new Error("Invalid finish layer " + name);
    values[name as Layer] = strength;
  }
  return layerKeys.some(key => values[key]) ? values : undefined;
}

// Four reusable trim and stencil masks in a single channel. Sample texel
// centres so an atlas exported for painting matches the baked masks exactly.
const tiles = ["flange", "stud", "scratch", "caution"] as const;
type Tile = typeof tiles[number];
const resolution = 256;
function stencil(tile: Tile, u: number, v: number) {
  const edge = Math.min(v, 1-v);
  const x = (fract(u*4)-.5)/4, y = edge-.054;
  const r = Math.hypot(x, y);
  switch (tile) {
    case "flange": return edge < .01 ? .15 : edge < .027 ? .98 : edge < .085 ? .55 : edge < .093 ? .26 : .5;
    case "stud": return r > .023 ? .5 : r > .018 ? .1 : Math.abs(x+y*.5)<.004 ? .18 : .92;
    case "scratch": {
      const strip = fract(u + v * 3 + .005 * noise(u,v,12));
      const mask = Math.min(strip,1-strip) < .006 || fract(2*u-v+.31) < .006;
      return mask && noise(u,v,17) > -.04 ? 1 : 0;
    }
    case "caution": {
      // Triangular enamel warning plaque with a knocked-out exclamation mark.
      const h = (v-.28)/.4, w = Math.abs(u-.5)/.23;
      if (h < 0 || h > 1 || w > h) return 0;
      if (h < .15 || h > .93 || w > h-.12 || (w<.085 && ((h>.3 && h<.65) || (h>.71 && h<.81)))) return .25;
      return 1;
    }
  }
}
function makeAtlas() {
  const pixels = new Uint8Array(resolution*resolution*tiles.length);
  for (const [index,tile] of tiles.entries()) {
    for (let y=0;y<resolution;y++) for (let x=0;x<resolution;x++) {
      pixels[(index*resolution+y)*resolution+x] = byte(stencil(tile,(x+.5)/resolution,(y+.5)/resolution)*255);
    }
  }
  return pixels;
}
let atlas: Uint8Array | undefined;
export function stockAtlas() {
  const pixels = atlas ??= makeAtlas();
  const rgba = new Uint8Array(pixels.length*4);
  for (const [i,value] of pixels.entries()) rgba.set([value,value,value,255],i*4);
  return { tiles, resolution, rgba };
}
function mask(tile: Tile, u: number, v: number) {
  const pixels = atlas ??= makeAtlas();
  return pixels[(tiles.indexOf(tile)*resolution+Math.floor(v*resolution))*resolution+Math.floor(u*resolution)]!/255;
}

// Tileable height and colour share the same features. Wrap differences at the tile boundaries.
export function surfacePixels(name: string, weather:number, layers?: Layers) {
  const aged = ["Brick", "Smut", "Granite", "Plaster", "Copper", "Oxide", "Pitch", "Tarnish", "Pewter", "Gunmetal",
    "Amber", "Glass", "Walnut", "Slate", "Shale", "Blue Shale", "Wine", "Porcelain"].includes(name);
  const metal = ["Copper", "Oxide", "Pitch", "Tarnish", "Pewter", "Gunmetal"].includes(name);
  const hardware = metal || ["Brass","Steel","Iron","Teal","Enamel","Warning"].includes(name);
  const edge = aged ? 256 : 128;
  const height = new Float32Array(edge * edge);
  const colour = new Uint8Array(edge * edge * 4);
  const normal = new Uint8Array(colour.length);
  const orm = new Uint8Array(colour.length);
  const at = (x: number, y: number) => ((y + edge) % edge) * edge + (x + edge) % edge;
  for (let y = 0; y < edge; y++) for (let x = 0; x < edge; x++) {
    const u = x / edge, v = y / edge, i = at(x, y);
    const grain = fract(Math.sin(13 * x + 157 * y) * 43758.5453);
    const patina = Math.sin(tau * (u * 3 + v * 2)) * Math.cos(tau * (v * 5 - u));
    let relief = grain * .11 + patina * .06;
    let tint = 211 + grain * 29 + patina * 14;
    const cloud = aged ? noise(u, v, 4) + .57 * noise(u, v, 13) + .31 * noise(u, v, 49) : 0;
    const streak = aged ? noise(u, v, 31, 3) + .57 * noise(u, v, 87, 5) : 0;
    let red = 0, blue = 0, roughness = 1, metallic = 1;
    if (aged) {
      tint = 211 + 53 * cloud + 27 * streak + 22 * (grain - .5);
      relief = .08 * cloud + .028 * streak + .04 * grain;
      roughness = .89 + .12 * cloud + .05 * grain;
    }
    if (name === "Oak" || name === "Walnut") {
      // Long fibres bend round a knot. Integer wave counts keep opposite edges continuous.
      const distance = Math.hypot(Math.sin(Math.PI * (u - .36)), .42 * Math.sin(Math.PI * (v - .58)));
      const knot = Math.exp(-56 * distance * distance);
      const fibre = u + .009 * Math.sin(tau * (v + 2 * u)) + .003 * patina + .04 * knot;
      const bands = Math.sin(tau * (11 * fibre + .27 * Math.sin(3 * tau * fibre)));
      const streak = Math.pow(.5 + .5 * Math.sin(tau * 28 * fibre + bands), 6);
      relief += .04 * bands - .09 * streak - .11 * knot;
      tint += 9 * bands - 33 * streak - 55 * knot - 4;
    } else if (name === "Brick" || name === "Smut") {
      const row = Math.floor(v * 18), course = u * 6 + row / 2;
      const seam = Math.min(fract(v * 18), fract(course) * 3) + .039 * (grain - .5);
      const firing = Math.sin(row * 82 + Math.floor(course) * 31);
      tint += firing * 26 - 12;
      red = 18 * firing;
      blue = -9 * firing;
      relief += .29 * grain + .22 * firing;
      if (seam < .135) {
        tint = 154 + grain * 32 + 34 * cloud;
        red = name === "Brick" ? -48 : -15;
        blue = name === "Brick" ? 29 : 14;
        relief -= .44 * (1 - seam / .135);
      }
    } else if (metal) {
      const oxide = Math.max(0, .39 * grain + .72 * cloud + .37 * streak - .32);
      const scratch = fract(u + v * 3 + .003 * cloud) < .004 && grain > .25;
      const brass = name === "Copper" || name === "Tarnish";
      red = oxide * (brass ? -105 : 73);
      blue = oxide * (brass ? 31 : -57);
      tint += 16 + (scratch ? 29 : 0) - 96 * oxide;
      roughness = .69 + .21 * grain + .23 * cloud + .57 * oxide;
      metallic = 1 - oxide;
      relief += .067 * grain - .25 * oxide - (scratch ? .14 : 0);
    } else if (name === "Granite" || name === "Plaster" || name === "Shale" || name === "Blue Shale") {
      relief += grain * .22;
      tint -= Math.max(0, streak) * 32;
    } else if (name === "Slate") {
      const course = Math.floor(v * 9);
      if (fract(v * 9) < .05 || fract(u * 6 + course * .5) < .033) {
        relief -= .64;
        tint -= 84;
      } else tint -= 31 * fract(v * 9);
    } else if (name === "Amber" || name === "Glass") {
      relief = .137 * noise(u, v, 26, 4) + .032 * grain;
      tint = 213 + 39 * cloud + 31 * streak + 13 * grain;
      roughness = .54 + .27 * grain + .3 * streak;
    } else if (name === "Lamp") {
      relief *= .12;
      tint = 239 + 14 * Math.cos(tau * (u + v));
    } else if (name === "Stone") {
      const course = Math.floor(v * 6);
      if (fract(v * 6) < .075 || fract(u * 3 + course / 2) < .04) {
        relief -= .85;
        tint -= 89;
      } else tint += 16 * Math.sin(72 * course + Math.floor(u * 3 + course / 2));
    } else if (name === "Warning") {
      if (fract(u + v) < .48) tint *= .13;
    } else if (name === "Leather") {
      const wrap = fract(6 * v + u);
      relief += .32 * Math.sin(tau * wrap);
      if (wrap < .12) tint -= 65;
    } else if (name === "Iron" || name === "Teal" || name === "Enamel") {
      const radius = Math.hypot(u - .5, v - .5);
      if (radius < .037) {
        relief += .8;
        tint += 30;
      } else if (radius < .05 || (name === "Iron" && u < .012)) {
        relief -= .38;
        tint -= 54;
      }
    }
    // A repeating metal trim with recessed joints, a raised lip and flush screw decals.
    // Encode the bevel in the height field so the fitting costs no geometry.
    if (metal && weather) {
      const border = Math.min(v,1-v);
      const screw = Math.hypot((fract(u*4)-.5)/4,border-.048);
      relief += border<.008 ? -.43 : border<.02 ? .14 : 0;
      if (screw<.019) {
        relief += screw<.014 ? .29 : -.17;
        tint -= screw<.014 ? 10 : 55;
      }
    }
    if (layers) {
      const grime = layers.soot * Math.max(0, .35 + noise(u,v,5) + .4*noise(u,v,29));
      const wet = layers.rain * Math.max(0, .32 + noise(u,v,47,3) + .32*noise(u,v,97,5));
      tint *= Math.max(.4, 1 - .39*grime - .16*wet);
      roughness = roughness*(1-.46*wet) + .14*grime;
      if (hardware) {
        const corrosion = layers.oxidation*Math.max(0, noise(u,v,7)+.62*noise(u,v,27)+.23*grain);
        const copper = ["Brass","Copper","Tarnish","Oxide"].includes(name);
        const scratch = mask("scratch",u,v)*layers.scratches;
        const lip = layers.trim*(mask("flange",u,v)+mask("stud",u,v)-256/255);
        relief += lip - .14*scratch - .17*corrosion;
        red += (copper ? -135 : 90)*corrosion;
        blue += (copper ? 24 : -84)*corrosion;
        tint += 38*lip + 42*scratch - 66*corrosion;
        roughness += .44*corrosion - .35*scratch;
        metallic *= 1-corrosion;
        const sign = mask("caution",u,v);
        if (sign && layers.warning && ["Warning","Enamel","Teal","Gunmetal"].includes(name)) {
          const ink = layers.warning*(.91+.18*grain);
          tint += ink*((sign>.5 ? 165 : 30)-tint);
          blue *= 1-ink;
          red *= 1-ink;
          if (sign>.5) { red += ink*77; blue -= ink*117; }
          relief += .1*ink;
          metallic *= 1-ink;
        }
      }
    }
    height[i] = relief;
    colour.set([byte(tint + red), byte(tint), byte(tint + blue)], i * 4);
    orm.set([255, byte(roughness * 255), byte(metallic * 255), 255], i * 4);
    colour[i * 4 + 3] = 255;
  }
  for (let y = 0; y < edge; y++) for (let x = 0; x < edge; x++) {
    const dx = height[at(x-1,y)]! - height[at(x+1,y)]!;
    const dy = height[at(x,y+1)]! - height[at(x,y-1)]!;
    if (weather || layers) {
      const i = at(x,y)*4;
      // Signed curvature of the wrapping relief separates convex wear from grime in seams.
      const curvature = 4*height[at(x,y)]!-height[at(x-1,y)]!-height[at(x+1,y)]!-height[at(x,y-1)]!-height[at(x,y+1)]!;
      const dirt = (layers?.soot ?? 0)*Math.max(0,-curvature)*.28 + weather*(Math.max(0,-curvature)*.24 + Math.max(0,noise(x/edge,y/edge,47,3))*.22);
      const wear = (weather*.16+(layers?.wear ?? 0)*.33)*Math.max(0,curvature);
      for(let channel=0;channel<3;channel++) colour[i+channel]=byte(colour[i+channel]!*(1-dirt)+wear*100);
      orm[i]=byte(255*(1-dirt));
      orm[i+1]=byte(orm[i+1]! + 32*dirt - 46*wear);
    }
    const scale = 127 / Math.hypot(dx, dy, 1);
    normal.set([byte(128 + dx * scale), byte(128 + dy * scale), byte(128 + scale), 255], at(x,y)*4);
  }
  return { edge, orm: aged || weather || layers ? orm : null, colour, normal };
}
