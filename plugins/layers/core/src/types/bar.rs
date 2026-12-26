use super::*;

const PLOT: f64 = 380.0;

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Bar {
    /// What the numbers are, e.g. "Orders per day".
    #[serde(default)]
    unit: String,
    #[serde(default)]
    direction: Direction,
    bars: Vec<One>,
}
#[derive(Debug, Default, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
enum Direction {
    #[default]
    Up,
    /// From left to right.
    Across,
}
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct One {
    key: String,
    name: String,
    value: f64,
    #[serde(default)]
    important: bool,
}

impl Kind for Bar {
    const ABOUT: &'static str = "Compares one number of several things or times, e.g. sales by month.";
    const RULES: &'static [&'static str] = &[
        "Up to 8 bars. With more, group them, or use a line chart.",
        "The axis always starts at 0.",
        "At most one bar is important.",
        "Use \"across\" for long names.",
    ];

    fn check(&self) -> Result<(), Wrong> {
        many("bars", &self.bars, 1, 60)?;
        keyed("bars", self.bars.iter().map(|b| &*b.key), &mut HashSet::new())?;
        short("unit", &self.unit, 60)?;
        for (i, b) in self.bars.iter().enumerate() {
            short(&format!("bars[{i}].name"), &b.name, 100)?;
            if b.value.is_nan() || b.value.abs() > 1e15 {
                return Err(wrong(format!("bars[{i}].value"), "This number is too large. Use a larger unit, e.g. millions."));
            }
        }
        Ok(())
    }

    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let ticks = ticks(self.bars.iter().map(|b| b.value));
        let (low, high) = (ticks[0], ticks[ticks.len() - 1]);
        let decimals = decimals(ticks[1] - ticks[0]);
        let label = |v: f64| write_number(v, decimals);
        let count = self.bars.len() as f64;
        let up = self.direction == Direction::Up;
        // The number at a bar must not touch the next one.
        let value = |b: &One| write_number(b.value, own_decimals(b.value));
        let number = |b: &One| Font::MonoBold.width(&value(b), SIDE, 0.0);
        let pitch = if up { (880.0 / count).clamp(52.0, 140.0).max(self.bars.iter().map(number).fold(0.0, f64::max) + 12.0) } else { 40.0 };
        // The numbers of negative bars are between the plot and the names.
        let below_zero = self.bars.iter().filter(|b| b.value < 0.0).map(number).fold(0.0, f64::max);
        let thick = (pitch * 0.65).round();
        let long = if up { PLOT } else { 640.0 };
        // From the start of the axis.
        let at = |v: f64| (v - low) / (high - low) * long;
        let total = pitch * count;
        let line = |s: &mut Scene, v: f64, c: Color, w: f64| {
            let (a, b) = if up { (p(0.0, long - at(v)), p(total, long - at(v))) } else { (p(at(v), 0.0), p(at(v), total)) };
            s.line("", Depth::Zone, a, b, stroke(c, w));
        };
        let mut widest = 0.0_f64;
        for v in &ticks {
            line(&mut s, *v, Role::Ink.at(0.08), 0.8);
            let t = label(*v);
            widest = widest.max(Font::Mono.width(&t, LABEL, 0.0));
            let (place, a) = if up { (p(-8.0, long - at(*v) + 3.6), Anchor::End) } else { (p(at(*v), total + 18.0), Anchor::Middle) };
            write(&mut s, "", Depth::Zone, place, &t, Font::Mono, LABEL, 0.0, Role::Muted.full(), a);
        }
        line(&mut s, 0.0, Role::Ink.at(0.3), 1.0);
        let (a, b) = if up { (p(0.0, 0.0), p(0.0, long)) } else { (p(0.0, total), p(long, total)) };
        s.line("", Depth::Zone, a, b, stroke(Role::Ink.at(0.25), 1.0));
        if !self.unit.trim().is_empty() {
            let at = if up { p(-widest - 26.0, long / 2.0) } else { p(long / 2.0, total + 40.0) };
            s.add("", Depth::Zone, Shape::Text { at, text: self.unit.trim().to_uppercase(), font: Font::Mono, size: LABEL, spacing: 0.14, color: Role::Muted.full(), anchor: Anchor::Middle, upright: up });
        }

        for (i, b) in self.bars.iter().enumerate() {
            let side = i as f64 * pitch + (pitch - thick) / 2.0;
            let (from, to) = (at(b.value.min(0.0)), at(b.value.max(0.0)));
            let body = if up { Rect::new(side, long - to, thick, to - from) } else { Rect::new(from, side, to - from, thick) };
            let role = if b.important { Role::Accent } else { Role::Muted };
            s.name(&b.key, &b.name);
            s.add(&b.key, Depth::Box, Shape::Rect { at: body, round: 0.0, fill: Some(Role::Paper.full()), stroke: None });
            s.add(&b.key, Depth::Box, Shape::Rect { at: body, round: 0.0, fill: Some(role.at(if b.important { 0.12 } else { 0.15 })), stroke: stroke(role.full(), 1.0) });
            let below = b.value < 0.0;
            let m = body.middle();
            let (place, a) = match (up, below) {
                (true, false) => (p(m.x, body.y - 8.0), Anchor::Middle),
                (true, true) => (p(m.x, body.bottom() + 16.0), Anchor::Middle),
                (false, false) => (p(body.right() + 8.0, m.y + 4.0), Anchor::Start),
                (false, true) => (p(body.x - 8.0, m.y + 4.0), Anchor::End),
            };
            // The number itself, with all its decimals.
            let font = if b.important { Font::MonoBold } else { Font::Mono };
            write(&mut s, &b.key, Depth::Front, place, &value(b), font, SIDE, 0.0, role.full(), a);
            let (lines, cut) = if up { wrap(&b.name, Font::Name, TEXT, pitch - 8.0, 3) } else { wrap(&b.name, Font::Name, TEXT, 240.0, 2) };
            for (k, l) in lines.iter().enumerate() {
                let place = if up {
                    // Below everything, so also under the number of a negative bar.
                    p(m.x, long + if below_zero > 0.0 { 38.0 } else { 22.0 } + 15.0 * k as f64)
                } else {
                    p(-12.0 - if below_zero > 0.0 { below_zero + 8.0 } else { 0.0 }, m.y + 4.5 - 7.5 * (lines.len() - 1) as f64 + 15.0 * k as f64)
                };
                write(&mut s, &b.key, Depth::Front, place, l, Font::Name, TEXT, 0.0, Role::Ink.full(), if up { Anchor::Middle } else { Anchor::End });
            }
            if cut {
                s.find("text_cut", &[&b.key], format!("The name \"{}\" is too long and was cut. Shorten it, or use \"across\".", b.name));
            }
        }
        let important: Vec<&str> = self.bars.iter().filter(|b| b.important).map(|b| &*b.key).collect();
        if important.len() > 1 {
            s.find("too_many_important", &important, "Only one bar can be the most important.".into());
        }
        too_much(&mut s, "bars", self.bars.len(), if up { 8 } else { 16 });
        s
    }
}

/// Round numbers from below the smallest to above the largest value, always with 0.
fn ticks(values: impl Iterator<Item = f64>) -> Vec<f64> {
    let (low, high) = values.fold((0.0_f64, 0.0_f64), |(a, b), v| (a.min(v), b.max(v)));
    let span = if high - low > 0.0 { high - low } else { 1.0 };
    let rough = span / 5.0;
    let unit = 10_f64.powf(rough.log10().floor());
    let step = [1.0, 2.0, 2.5, 5.0, 10.0].into_iter().map(|m| m * unit).find(|v| *v >= rough * 0.999).unwrap_or(unit * 10.0);
    let first = (low / step + 1e-9).floor() as i64;
    let last = ((high / step - 1e-9).ceil() as i64).max(first + 1);
    (first.min(0)..=last).map(|i| i as f64 * step).collect()
}
pub(super) fn decimals(step: f64) -> usize {
    (0..12).find(|d| { let v = step * 10_f64.powi(*d as i32); (v - v.round()).abs() < 1e-6 * v.abs().max(1.0) }).unwrap_or(12)
}
pub(super) fn own_decimals(v: f64) -> usize {
    v.to_string().split_once('.').map_or(0, |(_, d)| d.len().min(6))
}
/// With a thin space between thousands, which is understood everywhere.
pub(super) fn write_number(v: f64, decimals: usize) -> String {
    let text = format!("{:.decimals$}", v.abs());
    let (whole, rest) = text.split_once('.').map_or((&*text, None), |(a, b)| (a, Some(b)));
    let mut out = String::new();
    for (i, c) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i) % 3 == 0 && whole.len() > 4 {
            out.push('\u{a0}');
        }
        out.push(c);
    }
    let nothing = text.chars().all(|c| c == '0' || c == '.');
    format!("{}{out}{}", if v < 0.0 && !nothing { "−" } else { "" }, rest.map(|r| format!(".{r}")).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_axis_has_round_numbers_and_zero() {
        assert_eq!(ticks([72.0, 110.0].into_iter()), [0.0, 25.0, 50.0, 75.0, 100.0, 125.0]);
        assert_eq!(ticks([-3.0, 7.0].into_iter()), [-4.0, -2.0, 0.0, 2.0, 4.0, 6.0, 8.0]);
        assert_eq!(ticks([0.0].into_iter()).first(), Some(&0.0));
        assert_eq!(ticks([-5.0].into_iter()).last(), Some(&0.0));
        for v in [1e-9, 0.3, 1.0, 99.0, 100.0, 12345.0, 1e15, -1e15] {
            let t = ticks([v].into_iter());
            assert!(t.contains(&0.0) && t.len() < 9 && t[0] <= v && t[t.len() - 1] >= v, "{v}: {t:?}");
        }
    }
    #[test]
    fn numbers_are_easy_to_read() {
        assert_eq!(write_number(1234567.0, 0), "1\u{a0}234\u{a0}567");
        assert_eq!((write_number(1234.0, 0), write_number(-0.25, 2), write_number(-0.001, 1)), ("1234".into(), "−0.25".into(), "0.0".into()));
        assert_eq!((decimals(0.25), decimals(20.0), own_decimals(3.5)), (2, 0, 1));
    }
}
