# Bounded Shortbread PMTiles candidates for Maps

This recipe produces two **unapproved candidates**, not canonical catalog assets:
a Liechtenstein extract and its northern half. They differ in geographic contents,
coverage and immutable archive digest. The north candidate deliberately omits the
southern area; switching sources must visibly change that area. No historical
claims, effective dates, rendered-tile scraping or global downloads are involved.

Run the recipe on Linux x64 with [Eclipse Temurin 25.0.5.1+2](https://github.com/adoptium/temurin25-binaries/releases/tag/jdk-25.0.5.1%2B2), GNU `time`, GNU `timeout`, `tar` and Bun installed.
CI selects this build with `25.0.5+100000002.0.LTS`. Generated specs require the exact `25.0.5.1` version reported by `java -version`.

```sh
bun install --frozen-lockfile
# Explicit acquisition. Downloads ~114 MB; checks every declared SHA-256 and length.
bun examples/maps-shortbread/build.ts acquire
# Offline generation, upstream inspection, exhaustive tile verification and replay.
bun examples/maps-shortbread/build.ts build
# Offline, cache-independent replay and non-mutating archive verification.
bun examples/maps-shortbread/build.ts verify
```

The commands resolve paths relative to their source, regardless of caller CWD.
Acquisition is separate from generation and saves the source license, snapshot,
URLs, hashes and byte lengths in `.asset-tooling/maps-shortbread/acquisition.json`.
A changed/missing pin fails generation; it never invokes Planetiler downloads.
The acquired `.osm.pbf` is a legitimate Geofabrik regional extract, not OSM served
tiles. The current source is Geofabrik's retained annual snapshot; its PBF
replication timestamp is `2026-01-01T21:21:30Z`. The original daily
`liechtenstein-261025.osm.pbf` candidate was retired after that URL began
returning HTTP 404. Annual source files are preferable for rebuildable pins.
ODbL data requires **© OpenStreetMap contributors** attribution and the
[OpenStreetMap copyright/license information](https://www.openstreetmap.org/copyright).
See also [Geofabrik downloads](https://download.geofabrik.de/europe/liechtenstein.html).
These are contemporary source observations, not historical validity assertions.

Pinned external implementations:

- Planetiler **0.10.2**, release JAR SHA-256
  `f310bd0413e2e4512b27f4046d418664e8e1d3bf31603c2a70e23de06c167e4d`,
  93,278,824 bytes, upstream revision `0e5588c4a6e8c29a270a33afe8df62027d889604`,
  Apache-2.0. Uses its [configurable YAML facility](https://github.com/onthegomap/planetiler/tree/v0.10.2/planetiler-custommap).
- Geofabrik `liechtenstein-260101.osm.pbf`, SHA-256
  `38c281920dcf599754a1e58f399b88c35d18b40dff932bd4dd926aa1a79cda76`,
  3,255,783 bytes, ODbL-1.0. This is a fixed source snapshot, not `latest`.
- [go-pmtiles 1.31.2](https://github.com/protomaps/go-pmtiles/releases/tag/v1.31.2)
  Linux x64 release archive SHA-256
  `3ed7dbf4ec2e6dfe5e25b6f70d1ffc932729f93c86db353bf514dd71010a312f`,
  17,444,324 bytes, BSD-3-Clause. `pmtiles verify` is mandatory for the real recipe.
- The locked `pmtiles` 4.3.0 and `@mapbox/vector-tile` 2.0.4 upstream readers
  independently inspect the archive and every addressed MVT. No archive encoder,
  OSM parser, geometry engine or hosting service is implemented here.

## Profile and contract boundary

`examples/maps-shortbread/profile.yml` intentionally emits only the Maps-supported
Shortbread 1.0 geometry subset: `land`, `water_polygons`, `water_lines`, `streets`,
`buildings`, `boundaries`. Polygon/line geometry and `kind` properties follow that
subset; boundaries retain numeric `admin_level`. This is not Planetiler's default
OpenMapTiles output or a full Shortbread label/style implementation. Inland
coverage does not need an ocean dataset; do not reuse this profile for coastline
claims. Source bounds can contain empty areas; missing blank tiles are valid,
missing **addressed** tiles are invalid. Features crossing the clipped region
boundary are included using Planetiler's normal clipping/buffering.

Each candidate emits an ordinary version-1 AssetSpec, version-2 generation
receipt, `.pmtiles` archive, and `.manifest.json`. Generation uses the existing
`generateAsset`/`verifyAsset` receipt, dependency verification and cache policy.
The backend snapshots and verifies all declared inputs before launching Java.
Its observations are deterministic; measured timing/RSS/disk are emitted as
separate stderr JSON, so they cannot cause false receipt drift.

The manifest contains the Maps v1 **data metadata** plus asset-owned `archiveRef`.
`dataRevision` is exactly `sha256:<archive digest>`; `sourceId` is logical and
independent of URLs and snapshot dates. `tileSize: 512` means nominal CSS pixels;
`archiveRef.mvtExtent: 4096` describes MVT geometry units. Attribution, license and
source/generator provenance are required.

This metadata-only record is **not an activatable `MapsTileset`**. There is no
fake XYZ URL. Maps #268 owns the common metadata contract; #269 must bind an
archive reference to its PMTiles transport explicitly. Browser request scheduling,
styles, Map View state, geographic semantic authority, HTTP Range and CORS belong
to Maps #269/#270. A local verified archive does not establish runtime adoption.

Verification checks format/schema/CRS, digest/size/revision agreement, header
bounds/zoom/center, attribution, ordered unique directory entries, addressed tile
count, every tile's coverage, MVT version/extent, actual layer geometry/properties,
and representatives of water holes, waterways and buildings. A source-revision
collision fails closed. The generator initially exposed an upstream center-zoom
inconsistency for `minZoom:12`; the recipe uses `minZoom:10` and the inspector
rejects the invalid form rather than editing archive headers after generation.

## Resources and evidence

Both candidates are bounded to zooms **10–14**, with no more than 4096 addressed
tiles. A covers `[9.47,47.04,9.64,47.28]`; B covers
`[9.47,47.16,9.64,47.28]`. Generation uses two threads, 1 GiB JVM heap and a
180-second process limit with a five-second forced-termination grace period.
A source PBF above 16 MiB, profile above 64 KiB or JAR above 128 MiB is refused.
Allow at least **2 GiB RAM and 1 GiB free temporary disk** for this operation;
heap size is not total process RSS. It is an opt-in regional workload, never an
ordinary CI download or planet job.

The build logs wall milliseconds, GNU-time process peak RSS KiB, archive bytes,
and logical temporary file bytes sampled every 100 ms. Disk samples include
input snapshots and are a **lower bound** on instantaneous peak; filesystem
allocated blocks may differ. See the reviewable observation in
`examples/maps-shortbread/evidence.json`. Both candidates were rebuilt separately
and matching bytes were observed in this environment. The current annual
snapshot observation is in `examples/maps-shortbread/evidence-260101.json`;
`evidence.json` and `maps-decoder-evidence.json` preserve the historical
October candidate results and must not be used to pin the current source.
The backend remains
`exactCapable:false` and specs request `approximate`; these runs prove this pair's
repeat bytes, not a universal reproducibility guarantee across Java/OS versions.
`verifyAsset` reports `exact` only when its actual replay checks all match.

## Hermetic fixture and distribution

`test/fixtures/maps-shortbread/input.geojson` is owned, illustrative CC0-1.0
geometry with all six layers and a polygon interior ring. It asserts no actual
geographic facts. Its ~17 KiB archive is intentionally committed as a shared
format/compatibility smoke artifact. Ordinary tests read it locally; they need
neither Java, downloaded PBFs nor network access. Regenerate deliberately with the
pinned JAR and fixture `profile.yml`, `--input_path=<absolute input.geojson>`,
`--minzoom=10 --maxzoom=11 --bounds=9.47,47.04,9.64,47.28 --threads=1`.
The fixture provenance manifest records the exact input/profile/archive hashes.

Real archives and raw downloaded inputs stay under ignored `.asset-tooling/`.
They are not canonical payloads, are not inserted into `catalog/storage.json`, and
are not checked into normal Git. Consumer smoke testing can use the generated
local archive/manifest/receipt now. Maps #270 approves the two reviewed
source/profile/coverage recipes. The original #409 local candidates used an
October 25 daily Geofabrik extract, which is no longer retained at its source
URL; the maintained producer now pins Geofabrik's January 1, 2026 annual
snapshot. These are **different source data**, with different provenance and
archive hashes, and must be labelled accordingly. Planetiler's serialization is
only approximately reproducible across environments (as documented in #409),
so the archived #409 digests remain *reference evidence*, not falsely assumed
outputs of a different runner. The existing `Publish rolling releases` workflow
acquires the pinned inputs separately, runs the original recipe offline,
verifies the complete output bytes against their newly computed hashes and
the fixed provenance/metadata contract, and publishes the `maps-shortbread` rolling release
with its canonical tar, standalone PMTiles archives, machine-readable source
manifest and receipt reference. Unapproved bytes fail before publication.

Maps consumes those standalone objects by exact **digest-bearing filenames**,
re-verifies bytes and common metadata at Pages build time, and serves the copies
on its own Pages origin. Changing a rolling release cannot silently redefine a
deployed Maps `dataRevision`; losing an old version makes a subsequent build fail
until the consumer deliberately re-pins it. These released, derived OSM archives
remain ODbL-1.0, separate from the project's CC0 synthetic format fixture.

Do not advertise a release asset URL as browser-compatible until Maps has
verified actual **Range 206**, correct Content-Range and suitable CORS on that
host. GitHub release download availability alone does not prove that contract.

`asset-tooling/maps/shortbread` exports the candidate validator and archive verifier
for consumer compatibility tests. With a clean, pre-acquired Maps source checkout
that exports its metadata validator, check the explicit consumer boundary using:

```sh
bun examples/maps-shortbread/verify-maps-contract.ts /path/to/maps .asset-tooling/maps-shortbread/liechtenstein.manifest.json
```

The command records Maps' exact source revision and validates only common data
metadata through Maps' public server-safe validator. It adds no Maps dependency to
generic generation. `build` also exports six raw decoder-ready MVT samples and a
hash/coordinate/count-bearing `smoke/handoff.json` beside the archives; `export-smoke`
reconciles just this handoff. Maps can decode these through its own Rust/WASM
boundary independently of archive transport.

`examples/maps-shortbread/maps-decoder-evidence.json` records Maps' independent
Rust/WASM verification of all six SHA-verified raw samples: geographic and tile
pixel decoding agree on feature counts, actual water holes survive, building and
waterway geometry decode, and all geographic coordinates are finite. It identifies the exact
Maps source, WASM and handoff digests. This is decoder compatibility, not PMTiles
activation, browser performance or HTTP serving proof.

Reproduce that explicit compatibility observation after building the clean Maps
checkout's WASM artifacts:

```sh
bun examples/maps-shortbread/verify-maps-decoder.ts /path/to/maps .asset-tooling/maps-shortbread/smoke/handoff.json .asset-tooling/maps-shortbread/maps-decoder-evidence.json
```

This small adapter calls Maps' own public Rust/WASM exports. It does not reproduce
the decoder. MVT feature counts and decoded multipart primitive counts are kept
separate; geographic/pixel primitive totals and water-hole counts must agree.

The common metadata and decoder compatibility source is publicly reviewable in
[Maps PR #284](https://github.com/moritzbrantner/maps/pull/284), including
[the measured source commit](https://github.com/moritzbrantner/maps/commit/f034eedf9a8ef39a84cf4ab5e4b048bb9a274ea9).
The draft's Maps package-size budget decision does not grant PMTiles activation or
change the producer's candidate status. Byte-pinned fixture sources explicitly
retain LF on Windows Git checkouts; the backend checks each input's file-size
budget before snapshot allocation and rechecks actual size and hash after reading.
