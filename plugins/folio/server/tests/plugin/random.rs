use crate::*;

/// Two people edit one page through a network that loses replies. A simple model says what must be on it.
#[tokio::test]
async fn two_people_on_one_page() {
    let rounds: u64 = std::env::var("ROUNDS").ok().and_then(|r| r.parse().ok()).unwrap_or(8);
    for round in 0..rounds {
        let mut seed = 0x9e37_79b9_7f4a_7c15u64.wrapping_mul(round + 1);
        let mut roll = move |n: usize| { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; (seed % n as u64) as usize };
        let t = T::start().await;
        let p = t.page("p", None).await;
        let mut known: [BTreeMap<B, (i64, String)>; 2] = Default::default();
        // Place and text of each block, by what was said to be saved.
        let mut model: BTreeMap<B, (String, String)> = BTreeMap::new();
        let mut saves = 0;
        for step in 0..60 {
            let w = roll(2);
            let who = [t.asha(), t.bob()][w].clone();
            let mut groups: Vec<Vec<BlockChange>> = vec![];
            let mut free: Vec<_> = known[w].iter().map(|(id, v)| (*id, v.0)).collect();
            for g in 0..1 + roll(3) {
                let mut group = vec![];
                for c in 0..1 + roll(3) {
                    let (text, place) = (format!("{step}.{g}.{c}"), format!("a{}", 1 + roll(9)));
                    if free.is_empty() || roll(4) == 0 {
                        group.push(add(&block("text", &place, line(&text))));
                        continue;
                    }
                    let (id, v) = free.swap_remove(roll(free.len()));
                    group.push(match roll(4) {
                        0 => BlockChange::Delete { id, version: v },
                        1 => BlockChange::Move { id, place },
                        _ => edit(id, v, &text),
                    });
                }
                groups.push(group);
            }
            let request = WriteBlocks { page: p, groups: groups.clone() };
            let mut reply = who.call(request.clone()).await.unwrap();
            if roll(3) == 0 {
                let before = t.everything().await;
                let again = who.call(request).await.unwrap();
                assert_eq!(json!(again), json!(reply), "round {round}, step {step}");
                assert_eq!(t.everything().await, before);
                reply = again;
            }
            let mut read = false;
            for (group, done) in groups.into_iter().zip(reply) {
                let Written::Saved { versions } = done else {
                    assert!(matches!(done, Written::Conflict { .. }), "{done:?}");
                    read = true;
                    continue;
                };
                saves += 1;
                let versions: BTreeMap<_, _> = versions.into_iter().collect();
                let text = |c: &Value| c["text"][0]["text"].as_str().unwrap().to_string();
                for c in group {
                    match c {
                        BlockChange::Add { block: b } => { model.insert(b.id, (b.place, text(&b.content))); known[w].insert(b.id, (versions[&b.id], text(&b.content))); }
                        BlockChange::Edit { id, content, .. } => { model.get_mut(&id).unwrap().1 = text(&content); known[w].insert(id, (versions[&id], text(&content))); }
                        BlockChange::Move { id, place } => model.get_mut(&id).unwrap().0 = place,
                        BlockChange::Delete { id, .. } => { model.remove(&id); known[w].remove(&id); }
                    }
                }
            }
            if roll(12) == 0 {
                t.pass(11 * MINUTE).await;
            }
            let page = who.call(GetPage { id: p, today: None }).await.unwrap();
            let mut wanted: Vec<_> = model.iter().map(|(id, (place, text))| (place.clone(), *id, text.clone())).collect();
            wanted.sort();
            assert_eq!(page.blocks.iter().map(|b| (b.place.clone(), b.id, b.content["text"][0]["text"].as_str().unwrap().to_string())).collect::<Vec<_>>(), wanted, "round {round}, step {step}");
            if read {
                known[w] = page.blocks.into_iter().map(|b| (b.id, (b.version, String::new()))).collect();
            }
        }
        assert!(saves > 40, "{saves}");
        // Every version can be brought back.
        for v in t.asha().call(ListVersions { page: p }).await.unwrap() {
            let old = t.asha().call(GetVersion { id: v.id }).await.unwrap().blocks;
            let now = t.asha().call(RestoreVersion { id: v.id }).await.unwrap().blocks;
            let plain = |all: Vec<BlockInfo>| all.into_iter().map(|b| (b.id, b.place, b.content)).collect::<Vec<_>>();
            assert_eq!(plain(now), plain(old));
        }
        t.fits().await;
    }
}

/// Pages are moved, deleted, brought back and copied by chance. The tree stays a tree, and the model knows what is shown.
#[tokio::test]
async fn a_tree_by_chance() {
    let rounds: u64 = std::env::var("ROUNDS").ok().and_then(|r| r.parse().ok()).unwrap_or(6);
    for round in 0..rounds {
        let mut seed = 0xd1b5_4a32_d192_ed03u64.wrapping_mul(round + 1);
        let mut roll = move |n: usize| { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; (seed % n as u64) as usize };
        let t = T::start().await;
        // Parent, and with which page it was deleted.
        let mut model: BTreeMap<P, (Option<P>, Option<P>)> = BTreeMap::new();
        for step in 0..120 {
            let all: Vec<P> = model.keys().copied().collect();
            let any = |n: usize| all.get(n).copied();
            let (a, b) = (any(roll(all.len().max(1))), any(roll(all.len() + 1)));
            let above = |m: &BTreeMap<P, (Option<P>, Option<P>)>, id: P, of: P| { let mut n = Some(of); while let Some(p) = n { if p == id { return true } n = m.get(&p).and_then(|x| x.0); } false };
            let there = |m: &BTreeMap<P, (Option<P>, Option<P>)>, id: Option<P>| id.is_none_or(|i| m[&i].1.is_none());
            match (roll(5), a) {
                (0, _) | (_, None) => {
                    let id = Id::new();
                    let r = t.asha().call(CreatePage { id, parent: b, title: step.to_string(), icon: "".into(), place: "a0".into() }).await;
                    if there(&model, b) { r.unwrap(); model.insert(id, (b, None)); } else { refused(r, "folio.not_found"); }
                }
                (1 | 2, Some(a)) => {
                    let r = t.asha().call(MovePage { id: a, parent: b, place: "a1".into(), agreed: 0 }).await;
                    if !there(&model, Some(a)) || !there(&model, b) { refused(r, "folio.not_found"); }
                    else if b.is_some_and(|b| above(&model, a, b)) { refused(r, "folio.into_itself"); }
                    else { r.unwrap(); model.get_mut(&a).unwrap().0 = b; }
                }
                (3, Some(a)) => {
                    t.asha().call(TrashPages { ids: vec![a] }).await.unwrap();
                    if model[&a].1.is_none() {
                        // Not through one that is in the trash already.
                        let goes: Vec<P> = all.iter().copied().filter(|p| { let mut n = Some(*p); while let Some(i) = n { if model[&i].1.is_some() { return false } if i == a { return true } n = model[&i].0; } false }).collect();
                        for p in goes { model.get_mut(&p).unwrap().1 = Some(a); }
                    }
                }
                (_, Some(a)) => {
                    let r = t.asha().call(RestorePages { ids: vec![a] }).await;
                    match model[&a].1 {
                        None => r.unwrap(),
                        Some(w) if w != a => refused(r, "folio.not_found"),
                        Some(_) => {
                            r.unwrap();
                            if !there(&model, model[&a].0) { model.get_mut(&a).unwrap().0 = None; }
                            for v in model.values_mut().filter(|v| v.1 == Some(a)) { v.1 = None; }
                        }
                    }
                }
            }
            let shown: BTreeMap<P, Option<P>> = t.asha().call(Start {}).await.unwrap().pages.into_iter().map(|p| (p.id, p.parent)).collect();
            let wanted: BTreeMap<P, Option<P>> = model.iter().filter(|m| m.1.1.is_none()).map(|(id, m)| (*id, m.0)).collect();
            assert_eq!(shown, wanted, "round {round}, step {step}");
        }
        t.fits().await;
    }
}
