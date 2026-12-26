//! A picture of a drawing, so an agent can look at its work.
use crate::text::FILES;
use resvg::{
    tiny_skia::{Pixmap, Transform},
    usvg::{FontdbResolver, Options, Resolvers, Tree, fontdb::Database},
};
use std::sync::LazyLock;

/// Only our own fonts, so a picture is the same on every machine.
static FONTS: LazyLock<FontdbResolver> = LazyLock::new(|| {
    FontdbResolver::new(|| {
        let mut all = Database::new();
        FILES.iter().for_each(|f| all.load_font_data(f.to_vec()));
        all
    })
});

/// From an SVG with real colors. The longer side has at most `most` pixels. None if it cannot be drawn.
pub fn png(svg: &str, scale: f32, most: u32) -> Option<Vec<u8>> {
    let tree = Tree::from_str(svg, &Options::default(), &Resolvers { font: &*FONTS, ..Resolvers::default() }).ok()?;
    let (w, h) = (tree.size().width(), tree.size().height());
    let scale = scale.min(most as f32 / w.max(h));
    let mut picture = Pixmap::new((w * scale).ceil() as u32, (h * scale).ceil() as u32)?;
    resvg::render(&tree, Transform::from_scale(scale, scale), &mut picture.as_mut());
    picture.encode_png().ok()
}
