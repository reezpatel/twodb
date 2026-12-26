//! What charts share: axes with round numbers, and colors of series.
use super::{bar::{decimals, own_decimals, write_number}, *};

/// Colors of several series, the important one apart.
pub fn series(i: usize, important: bool) -> Color {
    const ALL: [Color; 6] = [Role::Ink.at(0.8), Role::Link.at(0.8), Role::Muted.at(0.5), Role::Link.at(0.4), Role::Ink.at(0.32), Role::Soft.at(0.7)];
    if important { Role::Accent.full() } else { ALL[i % ALL.len()] }
}
/// As written by the agent, with at most three decimals.
pub fn number(v: f64) -> String {
    write_number(v, own_decimals((v * 1000.0).round() / 1000.0).min(3))
}
/// About five round numbers around all values.
pub fn ticks(values: impl IntoIterator<Item = f64>, zero: bool) -> Vec<f64> {
    let (mut low, mut high) = values.into_iter().fold((f64::MAX, f64::MIN), |(a, b), v| (a.min(v), b.max(v)));
    if low > high {
        (low, high) = (0.0, 1.0);
    }
    if zero {
        (low, high) = (low.min(0.0), high.max(0.0));
    }
    let span = if high - low > high.abs().max(low.abs()) * 1e-9 { high - low } else { high.abs().max(1.0) };
    let rough = span / 5.0;
    let unit = 10_f64.powf(rough.log10().floor());
    let step = [1.0, 2.0, 2.5, 5.0, 10.0].into_iter().map(|m| m * unit).find(|v| *v >= rough * 0.999).unwrap_or(unit * 10.0);
    let first = (low / step + 1e-9).floor();
    let last = (high / step - 1e-9).ceil().max(first + 1.0);
    (0..=(last - first).round().min(20.0) as i32).map(|i| (first + f64::from(i)) * step).collect()
}
pub struct Axis {
    ticks: Vec<f64>,
    long: f64,
    up: bool,
}
impl Axis {
    pub fn new(ticks: Vec<f64>, long: f64, up: bool) -> Axis {
        Axis { ticks, long, up }
    }
    /// The place of a value. Up means that larger ones are higher.
    pub fn at(&self, v: f64) -> f64 {
        let (a, b) = (self.ticks[0], self.ticks[self.ticks.len() - 1]);
        let part = (v - a) / (b - a) * self.long;
        if self.up { self.long - part } else { part }
    }
    fn names(&self) -> Vec<(f64, String)> {
        let d = decimals(self.ticks[1] - self.ticks[0]);
        self.ticks.iter().map(|v| (self.at(*v), write_number(*v, d.min(9)))).collect()
    }
    /// Lines and numbers. `across` is how long the lines are, on the other axis.
    pub fn draw(&self, s: &mut Scene, across: f64, unit: &str) {
        let mut widest = 0.0_f64;
        for (at, name) in self.names() {
            let (a, b) = if self.up { (p(0.0, at), p(across, at)) } else { (p(at, 0.0), p(at, across)) };
            s.line("", Depth::Zone, a, b, stroke(Role::Ink.at(0.1), 0.8));
            widest = widest.max(Look::Detail.width(&name));
            if self.up {
                put(s, "", Depth::Zone, p(-10.0, at), &name, Look::Detail, Role::Muted.full(), Anchor::End, 200.0);
            } else {
                put(s, "", Depth::Zone, p(at, across + 16.0), &name, Look::Detail, Role::Muted.full(), Anchor::Middle, 200.0);
            }
        }
        if self.up {
            upright(s, p(-widest - 26.0, self.long / 2.0), unit, self.long);
        } else {
            put(s, "", Depth::Zone, p(self.long / 2.0, across + 40.0), unit, Look::Label, Role::Muted.full(), Anchor::Middle, self.long);
        }
    }
}
/// From the bottom to the top.
pub fn upright(s: &mut Scene, at: P, text: &str, most: f64) {
    let t = stack(&[(text, Look::Label, Role::Muted)], most, 1);
    if let Some((text, ..)) = t.lines.first() {
        s.add("", Depth::Zone, Shape::Text { at, text: text.clone(), font: Font::Mono, size: LABEL, spacing: 0.1, color: Role::Muted.full(), anchor: Anchor::Middle, upright: true });
    }
}
/// Names below a chart. Those that have no room are left out, the first and last stay.
pub fn below(s: &mut Scene, at: &[f64], names: &[String], y: f64) {
    let wide: Vec<f64> = names.iter().map(|n| Look::Detail.width(n).min(120.0)).collect();
    let last = names.len().saturating_sub(1);
    let end = at.get(last).map_or(0.0, |x| x - wide[last] / 2.0 - 8.0);
    let mut free = f64::MIN;
    for i in 0..names.len() {
        let half = wide[i] / 2.0;
        if at[i] - half >= free && (i == last || i == 0 || at[i] + half <= end) {
            put(s, "", Depth::Zone, p(at[i], y), &names[i], Look::Detail, Role::Muted.full(), Anchor::Middle, 120.0);
            free = at[i] + half + 8.0;
        }
    }
}
/// Names at the ends of lines, moved apart where they would meet.
pub fn at_ends(s: &mut Scene, x: f64, all: &[(&str, f64, String, Color)], anchor: Anchor) {
    let ys = spread(&all.iter().map(|a| a.1).collect::<Vec<_>>(), 17.0);
    for ((key, y, name, color), at) in all.iter().zip(ys) {
        let side = if anchor == Anchor::End { -1.0 } else { 1.0 };
        if (at - y).abs() > 1.0 {
            s.line(key, Depth::Wire, p(x + 3.0 * side, *y), p(x + 14.0 * side, at), stroke(Role::Ink.at(0.25), 0.8));
        }
        let role = if color.0 == Role::Accent { Role::Accent } else { Role::Ink };
        put(s, key, Depth::Front, p(x + 18.0 * side, at), name, Look::Body, role.full(), anchor, 220.0);
    }
}
pub fn at_least(at: String, v: f64, least: f64) -> Result<(), Wrong> {
    if v < least { Err(wrong(at, format!("This must not be less than {least}."))) } else { Ok(()) }
}

