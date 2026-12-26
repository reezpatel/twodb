//! How wide a text is, calculated from the fonts themselves, so it is known without a browser.
use std::sync::LazyLock;
use ttf_parser::Face;
use unicode_width::UnicodeWidthChar;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Font {
    /// What a person reads first.
    Name,
    Body,
    /// Ports, addresses, types, labels of arrows.
    Mono,
    MonoBold,
    Serif,
}
pub const FILES: [&[u8]; 5] = [
    include_bytes!("../fonts/Geist-SemiBold.ttf"),
    include_bytes!("../fonts/Geist-Regular.ttf"),
    include_bytes!("../fonts/GeistMono-Regular.ttf"),
    include_bytes!("../fonts/GeistMono-SemiBold.ttf"),
    include_bytes!("../fonts/InstrumentSerif-Italic.ttf"),
];
/// The same for browsers: family, weight and file. For drawings that leave TwoDB.
pub const WEB_FONTS: [(&str, u16, &[u8]); 4] = [
    ("Geist", 400, include_bytes!("../fonts/Geist-Regular.woff2")),
    ("Geist", 600, include_bytes!("../fonts/Geist-SemiBold.woff2")),
    ("Geist Mono", 400, include_bytes!("../fonts/GeistMono-Regular.woff2")),
    ("Geist Mono", 600, include_bytes!("../fonts/GeistMono-SemiBold.woff2")),
];
static FACES: LazyLock<Vec<Face<'static>>> =
    LazyLock::new(|| FILES.iter().map(|f| Face::parse(f, 0).expect("the fonts are part of the program")).collect());

impl Font {
    pub fn family(self) -> &'static str {
        match self {
            Font::Name | Font::Body => "'Geist', sans-serif",
            Font::Mono | Font::MonoBold => "'Geist Mono', monospace",
            Font::Serif => "'Instrument Serif', serif",
        }
    }
    pub fn bold(self) -> bool {
        matches!(self, Font::Name | Font::MonoBold)
    }
    pub fn italic(self) -> bool {
        self == Font::Serif
    }
    fn advance(self, c: char) -> Option<f64> {
        let face = &FACES[self as usize];
        Some(f64::from(face.glyph_hor_advance(face.glyph_index(c)?)?) / f64::from(face.units_per_em()))
    }
    /// `spacing` is in parts of the size, as in `letter-spacing: 0.06em`.
    pub fn width(self, text: &str, size: f64, spacing: f64) -> f64 {
        text.chars().map(|c| self.advance(c).unwrap_or_else(|| other(c)) + if c.width() == Some(0) { 0.0 } else { spacing }).sum::<f64>() * size
    }
    /// The letters that our fonts do not have. A browser takes another font for them, the PNG leaves them out.
    pub fn missing(self, text: &str) -> impl Iterator<Item = char> {
        text.chars().filter(move |&c| !c.is_whitespace() && self.advance(c).is_none())
    }
}
/// The width of a letter from a font that we do not know, rather too much.
fn other(c: char) -> f64 {
    match c.width() {
        Some(0) => 0.0,
        Some(1) => 0.75,
        _ => 1.1,
    }
}

/// Breaks a text into lines. True if something had to be left out.
pub fn wrap(text: &str, font: Font, size: f64, most: f64, lines: usize) -> (Vec<String>, bool) {
    let wide = |t: &str| font.width(t, size, 0.0) > most;
    let mut all = vec![String::new()];
    let mut cut = false;
    for word in text.split_whitespace() {
        let now = all.last_mut().expect("never empty");
        let longer = if now.is_empty() { word.to_string() } else { format!("{now} {word}") };
        if !wide(&longer) {
            *now = longer;
            continue;
        }
        if !now.is_empty() {
            all.push(String::new());
        }
        // A word that is too long by itself is broken anywhere.
        for c in word.chars() {
            let now = all.last_mut().expect("never empty");
            now.push(c);
            if wide(now) && now.chars().count() > 1 {
                now.pop();
                all.push(c.to_string());
            }
        }
    }
    if all.len() > lines {
        all.truncate(lines);
        cut = true;
        let last = all.last_mut().expect("at least one line");
        while wide(&format!("{last}…")) && last.pop().is_some() {}
        *last = format!("{}…", last.trim_end());
    }
    (all, cut)
}
