//! `cargo run -p layers-core --example draw -- <folder> [<type> <file with data>]` draws one file, or the examples of all types in
//! all themes.
use layers_core::{Paint, THEMES, TYPES, draw, png::png, scene::theme_css};
use std::{env::args, fs, path::Path};

fn main() {
    let all: Vec<String> = args().skip(1).collect();
    let folder = Path::new(all.first().expect("a folder"));
    fs::create_dir_all(folder).unwrap();
    // For a page that switches between themes, with the drawings that have roles instead of colors.
    let css: String = THEMES.iter().map(|t| format!("[data-theme={}]{{{}}}\n", t.id, theme_css(t))).collect();
    fs::write(folder.join("themes.css"), css).unwrap();
    let work: Vec<(String, String, String)> = match &all[1..] {
        [kind, file] => vec![(kind.clone(), Path::new(file).file_stem().unwrap().to_string_lossy().into(), fs::read_to_string(file).unwrap())],
        _ => TYPES.iter().map(|t| (t.id.into(), t.id.into(), t.example.into())).collect(),
    };
    for (kind, name, data) in work {
        match draw(&kind, &serde_json::from_str(&data).unwrap()) {
            Err(e) => println!("{name}: {} {}", e.at, e.why),
            Ok(d) => {
                d.findings().iter().for_each(|f| println!("{name}: {}", f.text));
                fs::write(folder.join(format!("{name}-roles.svg")), d.svg(&name, "", &name, Paint::Roles)).unwrap();
                for t in &THEMES {
                    let svg = d.svg(&name, "", &name, Paint::Theme(t));
                    fs::write(folder.join(format!("{name}-{}.svg", t.id)), &svg).unwrap();
                    fs::write(folder.join(format!("{name}-{}.png", t.id)), png(&svg, 1.5, 4096).unwrap()).unwrap();
                }
            }
        }
    }
}
