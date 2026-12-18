//! Run against a sibling Shooter checkout through check-gallery.sh.
use serde_json::Value;
use shooter_sim::{
    Arena,
    arena_kit::{self, Module, Placement, Turn},
    physics::Vec3i,
};
fn xyz(v: &Value) -> [i32; 3] {
    serde_json::from_value(v.clone()).unwrap()
}
fn main() {
    for path in std::env::args().skip(1) {
        let doc: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(doc["units"], "cm");
        assert_eq!(doc["up"], "Y");
        let mut arena = Arena::greybox();
        arena.placements = doc["placements"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| {
                let module = Module::ALL
                    .into_iter()
                    .find(|m| p["module"] == m.key())
                    .unwrap();
                let turn = Turn::ALL
                    .into_iter()
                    .find(|t| p["yaw"] == t.degrees())
                    .unwrap();
                Placement::new(module, xyz(&p["at"]), turn)
            })
            .collect();
        arena.pieces = arena_kit::pieces(&arena.placements);
        let world = arena.build_world(Vec3i::new(0, 0, 0)).unwrap();
        let mut samples = 0;
        let routes = doc["routes"].as_array().unwrap();
        assert_eq!(routes.len(), 4);
        for route in routes {
            let points: Vec<_> = route
                .as_array()
                .unwrap()
                .iter()
                .map(|v| {
                    let [x, y, z] = xyz(v);
                    Vec3i::new(x, y, z)
                })
                .collect();
            assert!(points.len() >= 2);
            for pair in points.windows(2) {
                let (a, b) = (pair[0], pair[1]);
                assert!(
                    arena.clear_walk(a, b) && arena.clear_walk(b, a),
                    "blocked {a:?} to {b:?}"
                );
                // clear_walk checks obstructions only. Also check for a missing deck or reversed ramp.
                let steps = ((a.x - b.x).abs().max((a.z - b.z).abs()) / 10).max(1);
                for i in 0..=steps {
                    let at = |s: i32, e: i32| s as f32 + (e - s) as f32 * i as f32 / steps as f32;
                    let origin = [at(a.x, b.x), at(a.y, b.y) + 20., at(a.z, b.z)];
                    let hit = world
                        .cast_ray(origin, [0., -40., 0.], |_| true)
                        .expect("unsupported route");
                    assert!(
                        (hit.fraction - 0.5).abs() < 0.03,
                        "wrong elevation at {origin:?}"
                    );
                    samples += 1;
                }
            }
        }
        println!(
            "{path}: {} placements, {} collision pieces, {samples} support probes",
            arena.placements.len(),
            arena.pieces.len()
        );
    }
}
