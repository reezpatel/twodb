//! What does not look good, in words that help an agent to correct it. Nobody can repair a drawing by hand, so this decides how good
//! the drawings are.
use crate::scene::{P, Rect, Scene, Shape, What};

/// Looks only at the drawing, so it works for all types.
pub fn look(scene: &mut Scene) {
    let boxes: Vec<(&str, Rect)> = scene.items.iter().filter(|i| i.what == What::Box).map(|i| (&*i.part, i.shape.bounds())).collect();
    let labels: Vec<(&str, Rect)> = scene.items.iter().filter(|i| i.what == What::Label).map(|i| (&*i.part, i.shape.bounds())).collect();
    let wires: Vec<_> = scene.items.iter().filter_map(|i| if let Shape::Wire(w) = &i.shape { Some((&*i.part, w)) } else { None }).collect();
    let called = |k: &str| format!("\"{}\"", scene.called(k));
    let mut found: Vec<(&'static str, [String; 2], String)> = vec![];
    let mut find = |code, a: &str, b: &str, text| found.push((code, [a.to_string(), b.to_string()], text));

    for (i, (a, at)) in labels.iter().enumerate() {
        for (b, other) in &boxes {
            if a != b && at.meets(other) {
                find("label_on_box", a, b, format!("The label {} touches the box {}. Shorten the label.", called(a), called(b)));
            }
        }
        for (b, other) in &labels[i + 1..] {
            if at.meets(other) {
                find("labels_meet", a, b, format!("The labels {} and {} touch each other. Shorten one of them, or leave it out.", called(a), called(b)));
            }
        }
        for (b, w) in wires.iter().filter(|w| w.0 != *a) {
            if w.points.windows(2).any(|s| at.grow(-1.0).meets(&thick(s[0], s[1]))) {
                find("label_on_arrow", a, b, format!("The label {} lies on the arrow {}. Shorten it.", called(a), called(b)));
            }
        }
    }
    for (i, (a, at)) in boxes.iter().enumerate() {
        for (b, other) in &boxes[i + 1..] {
            if at.grow(-1.0).meets(&other.grow(-1.0)) {
                find("boxes_meet", a, b, format!("{} and {} lie on each other.", called(a), called(b)));
            }
        }
    }
    for (i, (a, w)) in wires.iter().enumerate() {
        for (b, at) in boxes.iter().filter(|b| b.0 != w.from && b.0 != w.to) {
            if w.points.windows(2).any(|s| at.grow(-2.0).meets(&thick(s[0], s[1]))) {
                find("arrow_through_box", a, b, format!("The arrow {} runs through {}. Fewer arrows, or another order, helps.", called(a), called(b)));
            }
        }
        for (b, v) in &wires[i + 1..] {
            if w.points.windows(2).any(|s| v.points.windows(2).any(|t| along((s[0], s[1]), (t[0], t[1])) > 4.0)) {
                find("arrows_meet", a, b, format!("The arrows {} and {} run on top of each other. Leave one out, or join them.", called(a), called(b)));
            }
        }
    }
    let mut seen = vec![];
    for (code, parts, text) in found {
        if !seen.contains(&text) {
            seen.push(text.clone());
            scene.find(code, &[&parts[0], &parts[1]], text);
        }
    }
}
fn thick(a: P, b: P) -> Rect {
    Rect::around([a, b]).grow(0.5)
}
/// How long two lines lie on each other.
fn along((a, b): (P, P), (c, d): (P, P)) -> f64 {
    let share = |a: f64, b: f64, c: f64, d: f64| a.max(b).min(c.max(d)) - a.min(b).max(c.min(d));
    let same = |a: f64, b: f64, c: f64, d: f64| [b, c, d].iter().all(|v| (v - a).abs() < 1.0);
    if same(a.y, b.y, c.y, d.y) {
        share(a.x, b.x, c.x, d.x)
    } else if same(a.x, b.x, c.x, d.x) {
        share(a.y, b.y, c.y, d.y)
    } else {
        0.0
    }
}
