use super::*;

data! {
    /// Fields of a packet or a file, bit by bit.
    Packet {
        /// Bits in a row. 32 if left out.
        #[serde(default)] row: Option<f64>,
        /// In their order.
        fields: Vec<Field>,
    }
    Field {
        name: String,
        /// How many. All positions are calculated.
        bits: f64,
        #[serde(default)] important: bool,
    }
}
impl Kind for Packet {
    const ABOUT: &'static str = "What is where in a packet, a header or a register, down to the bit.";
    const RULES: &'static [&'static str] = &["Real names from the document.", "Fields of 1 to 3 bits need names of up to 4 letters.", "Payload of any length: 32 or 64 bits, with \"…\" in its name."];

    fn check(&self) -> Result<(), Wrong> {
        many("fields", &self.fields, 1, 200)?;
        if !self.row.is_none_or(|r| [8.0, 16.0, 32.0, 64.0].contains(&r)) {
            return Err(wrong("row", "This must be 8, 16, 32 or 64."));
        }
        for (i, f) in self.fields.iter().enumerate() {
            if !(1.0..=2048.0).contains(&f.bits) || f.bits.fract() != 0.0 {
                return Err(wrong(format!("fields[{i}].bits"), "This must be a whole number from 1 to 2048."));
            }
        }
        if self.fields.iter().map(|f| f.bits).sum::<f64>() > 8192.0 {
            return Err(wrong("fields", "All together at most 8192 bits."));
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        const WIDE: f64 = 1024.0;
        const HIGH: f64 = 68.0;
        let mut s = Scene::default();
        let row = self.row.unwrap_or(32.0) as usize;
        let bit = WIDE / row as f64;
        for i in (0..row).step_by(row / 8) {
            put(&mut s, "", Depth::Zone, p((i as f64 + 0.5) * bit, 6.0), &i.to_string(), Look::Detail, Role::Muted.full(), Anchor::Middle, 40.0);
        }
        put(&mut s, "", Depth::Zone, p(WIDE - bit / 2.0, 6.0), &(row - 1).to_string(), Look::Detail, Role::Muted.full(), Anchor::Middle, 40.0);
        let mut at = 0;
        let mut last = usize::MAX;
        for (i, f) in self.fields.iter().enumerate() {
            let key = format!("field {i}");
            let bits = f.bits as usize;
            let end = at + bits;
            let role = if f.important { Role::Accent } else { Role::Ink };
            s.name(&key, &f.name);
            let mut from = at;
            let mut first = true;
            while from < end {
                let (line, x) = (from / row, from % row);
                let to = end.min((line + 1) * row);
                let r = Rect::new(x as f64 * bit, 20.0 + line as f64 * HIGH, (to - from) as f64 * bit, HIGH);
                if line != last {
                    put(&mut s, "", Depth::Zone, p(-12.0, r.middle().y), &(line * row).to_string(), Look::Detail, Role::Soft.full(), Anchor::End, 60.0);
                    last = line;
                }
                s.add(&key, Depth::Box, Shape::Rect { at: r, round: 0.0, fill: Some(if f.important { Role::Accent.at(0.1) } else { Role::Raised.full() }), stroke: stroke(role.full(), 1.0) });
                if first {
                    let where_ = if bits == 1 { at.to_string() } else { format!("{at}–{}", end - 1) };
                    let place = format!("{where_} · {bits} bit{}", if bits == 1 { "" } else { "s" });
                    if r.w >= 90.0 {
                        let t = stack(&[(&f.name, Look::Name, role), (&place, Look::Detail, Role::Muted)], r.w - 12.0, 1);
                        t.draw(&mut s, &key, Depth::Front, r.middle().x, r.middle().y - t.h / 2.0, Anchor::Middle);
                    } else if Look::Detail.width(&f.name) <= r.w - 4.0 {
                        put(&mut s, &key, Depth::Front, r.middle(), &f.name, Look::Detail, role.full(), Anchor::Middle, r.w);
                    } else {
                        // From the bottom to the top, as it is narrow.
                        let t = stack(&[(&f.name, Look::Detail, role)], HIGH - 8.0, 1);
                        if let Some((text, ..)) = t.lines.first() {
                            s.add(&key, Depth::Front, Shape::Text { at: p(r.middle().x + 4.0, r.middle().y), text: text.clone(), font: Font::Mono, size: DETAIL, spacing: 0.0, color: role.full(), anchor: Anchor::Middle, upright: true });
                        }
                        if t.cut {
                            cut(&mut s, &key, &f.name);
                        }
                    }
                } else {
                    put(&mut s, &key, Depth::Front, r.middle(), "…", Look::Detail, Role::Soft.full(), Anchor::Middle, 20.0);
                }
                first = false;
                from = to;
            }
            at = end;
        }
        let y = 20.0 + at.div_ceil(row) as f64 * HIGH + 20.0;
        put(&mut s, "", Depth::Zone, p(0.0, y), &format!("{at} bits = {} bytes", at as f64 / 8.0), Look::Detail, Role::Soft.full(), Anchor::Start, 300.0);
        let important: Vec<String> = self.fields.iter().enumerate().filter(|f| f.1.important).map(|f| format!("field {}", f.0)).collect();
        too_many_important(&mut s, &important.iter().map(|k| &**k).collect::<Vec<_>>());
        s
    }
}

