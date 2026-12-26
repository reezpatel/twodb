//! Random graphs, compared with a slow and simple calculation: which steps run in the end does not depend on their order.
use kinetic_api::*;
use kinetic_core::flow::{Have, next};
use serde_json::json;
use std::collections::HashMap;

struct Dice(u64);
impl Dice {
    fn to(&mut self, n: usize) -> usize {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (self.0 >> 33) as usize % n
    }
}

#[test]
fn as_a_simple_calculation() {
    for seed in 0..20_000 {
        let mut d = Dice(seed * 7919 + 1);
        let n = 1 + d.to(12);
        let steps: Vec<_> = (0..n).map(|i| json!({ "id": format!("s{i}"), "name": format!("s{i}"), "inside": null, "x": 0.0, "y": 0.0, "does": { "kind": "merge", "how": "first" }, "time_limit": null, "tries": 0, "if_failed": "stop" })).collect();
        let way = |w: usize| if w == 0 { None } else { Some(format!("w{w}")) };
        let mut lines = vec![];
        for to in 0..n {
            for _ in 0..d.to(4) {
                let from = d.to(to + 2);
                // Two triggers, only the first one has started the run.
                let (from, w) = match from {
                    0 => ("t0".to_string(), 0),
                    1 => ("t1".to_string(), 0),
                    f => (format!("s{}", f - 2), d.to(3)),
                };
                lines.push(json!({ "from": from, "way": way(w), "to": format!("s{to}") }));
            }
        }
        let t = |id| json!({ "id": id, "x": 0.0, "y": 0.0, "on": { "kind": "call", "input": null } });
        let g: Graph = serde_json::from_value(json!({ "triggers": [t("t0"), t("t1")], "steps": steps, "lines": lines, "notes": [] })).unwrap();
        let leaves: Vec<Option<String>> = (0..n).map(|_| way(d.to(3))).collect();

        // Steps only depend on earlier ones, so one pass is enough.
        let mut runs = vec![false; n];
        for i in 0..n {
            runs[i] = g.lines.iter().filter(|l| l.to == format!("s{i}")).any(|l| match &*l.from {
                "t0" => true,
                "t1" => false,
                s => {
                    let from: usize = s[1..].parse().unwrap();
                    runs[from] && leaves[from] == l.way
                }
            });
        }

        let mut have: HashMap<String, Have> = HashMap::new();
        let mut open: Vec<String> = vec![];
        let mut began = vec![0; n];
        loop {
            let r = next(&g, None, "t0", &have);
            assert_eq!(next(&g, None, "t0", &have), r);
            for s in r.skip {
                assert!(have.insert(s, Have::Skipped).is_none());
            }
            for s in r.ready {
                began[s[1..].parse::<usize>().unwrap()] += 1;
                assert!(have.insert(s.clone(), Have::Open).is_none());
                open.push(s);
            }
            assert_eq!(next(&g, None, "t0", &have).complete, open.is_empty(), "seed {seed}");
            if open.is_empty() {
                break;
            }
            let s = open.swap_remove(d.to(open.len()));
            let i: usize = s[1..].parse().unwrap();
            have.insert(s, Have::Left(leaves[i].clone()));
        }
        assert_eq!(began, runs.iter().map(|r| *r as i32).collect::<Vec<_>>(), "seed {seed}");
        assert_eq!(have.len(), n);
    }
}
