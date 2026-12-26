//! `cargo run -p layers-core --example icons -- <folder>` draws all icons of each set, to look at them after `icons/build.mjs`.
use layers_core::{
    Paint, THEMES, icons,
    png::png,
    scene::{Depth, Rect, Scene, Shape, svg},
    theme::Role,
};
use std::{env::args, fs, path::Path};

fn main() {
    let folder = args().nth(1).expect("a folder");
    let all = icons::search("", usize::MAX);
    for (set, _) in icons::SETS {
        let mut own: Vec<_> = all.iter().filter(|i| i.set == *set).collect();
        own.sort_by_key(|i| i.name);
        for (page, some) in own.chunks(700).enumerate() {
            let mut s = Scene::default();
            for (i, icon) in some.iter().enumerate() {
                let at = Rect::new((i % 28) as f64 * 44.0 + 6.0, (i / 28) as f64 * 44.0 + 6.0, 32.0, 32.0);
                s.add(icon.name, Depth::Front, Shape::Icon { at, icon, color: Role::Ink.full() });
            }
            let name = format!("icons-{set}-{page}");
            let text = svg(&s, Rect::new(0.0, 0.0, 28.0 * 44.0, some.len().div_ceil(28) as f64 * 44.0), &name, "", &name, Paint::Theme(&THEMES[0]));
            fs::write(Path::new(&folder).join(format!("{name}.png")), png(&text, 1.0, 4096).unwrap()).unwrap();
            fs::write(Path::new(&folder).join(format!("{name}.svg")), text).unwrap();
        }
    }
}
