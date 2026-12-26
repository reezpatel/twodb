#![doc = include_str!("../README.md")]
pub mod board;
pub mod findings;
pub mod icons;
pub mod merge;
pub mod place;
pub mod png;
pub mod route;
pub mod scene;
pub mod text;
pub mod theme;
pub mod types;

pub use scene::Paint;
use scene::{Rect, Scene};
use serde::Serialize;
use serde_json::Value;
pub use theme::{THEMES, Theme};
pub use types::{TYPES, Type};

/// The data cannot be drawn. The whole change is refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Wrong {
    /// Where in the data, e.g. `arrows[2].to`.
    pub at: String,
    pub why: String,
}
/// It was drawn, but does not look good.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Finding {
    pub code: &'static str,
    /// The keys of the parts it is about.
    pub parts: Vec<String>,
    pub text: String,
}
#[derive(Debug, Clone)]
pub struct Drawing {
    pub scene: Scene,
    pub view: Rect,
}
/// Free space around a drawing.
const MARGIN: f64 = 40.0;

/// Draws the data of a diagram of this type. It never panics.
pub fn draw(kind: &str, data: &Value) -> Result<Drawing, Wrong> {
    let t = Type::choose(kind, data)?;
    let mut scene = (t.draw)(data)?;
    findings::look(&mut scene);
    let missing: String = missing(&scene).into_iter().take(12).collect();
    if !missing.is_empty() {
        scene.find("letters", &[], format!("Our fonts do not have these letters: {missing}. Browsers show them, the picture (PNG) does not."));
    }
    let b = scene.bounds().grow(MARGIN);
    let (x, y) = (b.x.floor(), b.y.floor());
    Ok(Drawing { view: Rect::new(x, y, (b.right() - x).ceil(), (b.bottom() - y).ceil()), scene })
}
fn missing(scene: &Scene) -> Vec<char> {
    let mut all = vec![];
    for i in &scene.items {
        if let scene::Shape::Text { text, font, .. } = &i.shape {
            for c in font.missing(text) {
                if !all.contains(&c) {
                    all.push(c);
                }
            }
        }
    }
    all
}
impl Drawing {
    pub fn svg(&self, title: &str, about: &str, prefix: &str, paint: Paint) -> String {
        scene::svg(&self.scene, self.view, title, about, prefix, paint)
    }
    /// Every text in it once, for a search and a short description.
    pub fn words(&self) -> String {
        let mut all: Vec<&str> = vec![];
        for i in self.scene.items.iter().filter(|i| i.depth != scene::Depth::Back) {
            if let scene::Shape::Text { text, .. } = &i.shape
                && !all.contains(&text.trim())
            {
                all.push(text.trim());
            }
        }
        all.join(" · ")
    }
    pub fn findings(&self) -> &[Finding] {
        &self.scene.findings
    }
}
