use super::*;

data! {
    /// Things with their fields, and how many of one belong to one of the other.
    Er {
        entities: Vec<Entity>,
        #[serde(default)] relations: Vec<Relation>,
    }
    Entity {
        key: String,
        name: String,
        #[serde(default)] fields: Vec<Field>,
        #[serde(default)] kind: EntityKind,
        #[serde(default)] important: bool,
    }
    Field {
        name: String,
        /// "uuid", "text".
        #[serde(default, rename = "type")] what: String,
        #[serde(default)] role: FieldRole,
    }
    Relation {
        #[serde(default)] key: Option<String>,
        from: String,
        to: String,
        /// A verb: "writes".
        #[serde(default)] label: String,
        /// How many at each end: "1", "N", "0..1".
        #[serde(default)] from_count: String,
        #[serde(default)] to_count: String,
    }
    /// Tables as they are in the database. The arrows come from `references`.
    Schema {
        #[serde(default)] groups: Vec<TableGroup>,
        tables: Vec<Table>,
    }
    TableGroup { key: String, name: String, }
    Table {
        /// E.g. "public.orders".
        name: String,
        #[serde(default)] group: Option<String>,
        columns: Vec<Column>,
        #[serde(default)] indexes: Vec<String>,
        #[serde(default)] important: bool,
    }
    Column {
        name: String,
        /// "uuid", "numeric(12,2)".
        #[serde(rename = "type")] what: String,
        #[serde(default)] flags: Vec<Flag>,
        /// The name of the table that this column points to.
        #[serde(default)] references: Option<String>,
        /// "cascade", "restrict", "set null".
        #[serde(default)] on_delete: String,
    }
}
choice! {
    EntityKind {
        Entity,
        /// Only joins two others.
        Join,
    }
    FieldRole {
        Plain,
        /// The primary key.
        Id,
        /// The key of another one.
        Reference,
    }
    Flag {
        /// Primary key.
        Pk,
        /// Unique.
        Uq,
        /// Not null.
        Nn,
    }
}
const ROW: f64 = 22.0;
const TOP: f64 = 40.0;

/// A line of a table: name, chips, type.
struct Line {
    name: String,
    what: String,
    chips: Vec<&'static str>,
    strong: bool,
}
struct Sheet<'a> {
    name: &'a str,
    tag: &'a str,
    lines: Vec<Line>,
    more: &'a [String],
    skin: Skin,
}
impl Sheet<'_> {
    /// The width of names, chips and types.
    fn parts(&self) -> (f64, f64, f64) {
        let most = |f: &dyn Fn(&Line) -> f64| self.lines.iter().map(f).fold(0.0, f64::max);
        (most(&|l| Look::Detail.width(&l.name).min(220.0)), most(&|l| l.chips.len() as f64 * 24.0), most(&|l| Look::Detail.width(&l.what).min(160.0)))
    }
    fn size(&self) -> (f64, f64) {
        let (a, b, c) = self.parts();
        let head = Look::Name.width(self.name).min(260.0) + Look::Tag.width(self.tag) + 40.0;
        let more = self.more.iter().map(|m| Look::Detail.width(m).min(280.0) + 24.0).fold(0.0, f64::max);
        let w = (a + b + c + 60.0).max(head).max(more).max(180.0);
        let more = if self.more.is_empty() { 0.0 } else { 24.0 + 18.0 * self.more.len() as f64 };
        (grid(w / 2.0) * 2.0, grid((TOP + ROW * self.lines.len() as f64 + 8.0 + more) / 2.0) * 2.0)
    }
    fn draw(&self, s: &mut Scene, id: &str, at: Rect) {
        plate(s, id, at, 6.0, self.skin);
        let role = self.skin.line.0;
        s.line(id, Depth::Front, p(at.x, at.y + TOP - 4.0), p(at.right(), at.y + TOP - 4.0), stroke(role.at(0.4), 0.8));
        put(s, id, Depth::Front, p(at.x + 12.0, at.y + 18.0), self.name, Look::Name, Role::Ink.full(), Anchor::Start, 260.0);
        put(s, id, Depth::Front, p(at.right() - 12.0, at.y + 18.0), self.tag, Look::Tag, Role::Soft.full(), Anchor::End, 100.0);
        let (a, ..) = self.parts();
        for (i, l) in self.lines.iter().enumerate() {
            let y = at.y + TOP + ROW * (i as f64 + 0.5);
            put(s, id, Depth::Front, p(at.x + 12.0, y), &l.name, Look::Detail, if l.strong { Role::Ink } else { Role::Muted }.full(), Anchor::Start, 220.0);
            for (j, c) in l.chips.iter().enumerate() {
                let chip = Rect::new(at.x + 24.0 + a + j as f64 * 24.0, y - 6.5, 20.0, 13.0);
                s.add(id, Depth::Front, Shape::Rect { at: chip, round: 2.0, fill: None, stroke: stroke(Role::Soft.at(0.5), 0.8) });
                write(s, id, Depth::Front, p(chip.middle().x, y + 3.2), c, Font::Mono, TAG, 0.0, Role::Soft.full(), Anchor::Middle);
            }
            put(s, id, Depth::Front, p(at.right() - 12.0, y), &l.what, Look::Detail, Role::Soft.full(), Anchor::End, 160.0);
        }
        if !self.more.is_empty() {
            let y = at.y + TOP + ROW * self.lines.len() as f64 + 4.0;
            s.line(id, Depth::Front, p(at.x, y), p(at.right(), y), stroke(role.at(0.25), 0.8));
            put(s, id, Depth::Front, p(at.x + 12.0, y + 12.0), "Indexes", Look::Tag, Role::Soft.full(), Anchor::Start, 100.0);
            for (i, m) in self.more.iter().enumerate() {
                put(s, id, Depth::Front, p(at.x + 12.0, y + 29.0 + 18.0 * i as f64), m, Look::Detail, Role::Muted.full(), Anchor::Start, 280.0);
            }
        }
    }
}
/// How many, beside the end of an arrow.
fn count(s: &mut Scene, key: &str, end: P, next: P, text: &str) {
    let text = text.trim();
    if text.is_empty() {
        return;
    }
    let w = Look::Detail.width(text).min(60.0) + 4.0;
    let at = if (next.y - end.y).abs() < 0.01 {
        Rect::new(if next.x > end.x { end.x + 5.0 } else { end.x - 5.0 - w }, end.y - 17.0, w, 13.0)
    } else {
        Rect::new(end.x + 5.0, if next.y > end.y { end.y + 5.0 } else { end.y - 18.0 }, w, 13.0)
    };
    put(s, key, Depth::Label, at.middle(), text, Look::Detail, Role::Ink.full(), Anchor::Middle, 60.0);
}

impl Er {
    fn arrows(&self) -> Vec<Arrow> {
        self.relations.iter().map(|r| Arrow { key: r.key.clone(), ..Arrow::simple(&r.from, &r.to, &r.label) }).collect()
    }
}
impl Kind for Er {
    const ABOUT: &'static str = "The things a program knows about, their fields, and how they belong together. Before there are tables.";
    const RULES: &'static [&'static str] = &["One thing is important: the one all others belong to.", "Only fields that matter for understanding, not all.", "Relations are verbs, with how many at each end."];

    fn check(&self) -> Result<(), Wrong> {
        many("entities", &self.entities, 1, 100)?;
        self.entities.iter().enumerate().try_for_each(|(i, e)| many(&format!("entities[{i}].fields"), &e.fields, 0, 60))?;
        check_graph("entities", &self.entities.iter().map(|n| &*n.key).collect::<Vec<_>>(), ("groups", &[]), &[], &self.arrows())
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let keys: Vec<&str> = self.entities.iter().map(|n| &*n.key).collect();
        let mark = |r: FieldRole| match r {
            FieldRole::Plain => "",
            FieldRole::Id => "# ",
            FieldRole::Reference => "→ ",
        };
        let sheets: Vec<Sheet> = self.entities.iter().map(|e| {
            let join = e.kind == EntityKind::Join;
            let lines = e.fields.iter().map(|f| Line { name: format!("{}{}", mark(f.role), f.name), what: f.what.clone(), chips: vec![], strong: f.role != FieldRole::Plain }).collect();
            Sheet { name: &e.name, tag: if join { "join" } else { "" }, lines, more: &[], skin: if join { MAYBE } else { PLAIN }.or_focus(e.important) }
        }).collect();
        let arrows = self.arrows();
        // Room for the numbers at both ends of the label.
        let mut plan = edges(&arrows, &keys);
        plan.iter_mut().for_each(|e| e.label = Some(e.label.map_or((48.0, LABEL_HIGH), |(w, h)| (w + 56.0, h))));
        let laid = lay(&mut s, &sheets.iter().map(|x| Spot::new(x.size(), None)).collect::<Vec<_>>(), &[], plan, false, P::default());
        for ((a, r), (way, label)) in arrows.iter().zip(&self.relations).zip(laid.ways) {
            let key = a.key();
            s.name(&key, if a.label.trim().is_empty() { &key } else { &a.label });
            count(&mut s, &key, way[0], way[1], &r.from_count);
            count(&mut s, &key, way[way.len() - 1], way[way.len() - 2], &r.to_count);
            wire(&mut s, &key, way, stroke(Role::Muted.full(), 1.2).expect("a line"), Head::None, (&a.from, &a.to));
            if let (Some(at), Some((w, h))) = (label, a.label_size()) {
                put_label(&mut s, &key, Rect::new(at.middle().x - w / 2.0, at.y, w, h), &a.label, Role::Muted);
            }
        }
        hops(&mut s);
        for ((e, x), at) in self.entities.iter().zip(&sheets).zip(laid.boxes) {
            s.name(&e.key, &e.name);
            x.draw(&mut s, &e.key, at);
        }
        only_one_important(&mut s, &self.entities.iter().filter(|n| n.important).map(|n| &*n.key).collect::<Vec<_>>());
        too_much(&mut s, "things", self.entities.len(), 8);
        s
    }
}
impl Schema {
    fn arrows(&self) -> Vec<Arrow> {
        let mut out = vec![];
        for (i, t) in self.tables.iter().enumerate() {
            for (j, c) in t.columns.iter().enumerate() {
                if let Some(to) = c.references.as_ref().filter(|r| **r != t.name) {
                    let label = if c.on_delete.trim().is_empty() { String::new() } else { format!("on delete {}", c.on_delete.trim()) };
                    // Two columns with the same name would be odd, but must not break anything.
                    let twice = t.columns[..j].iter().any(|x| x.name == c.name);
                    let key = if twice { format!("{i}.{j}") } else { format!("{}.{}", t.name, c.name) };
                    out.push(Arrow { key: Some(key), ..Arrow::simple(&t.name, to, &label) });
                }
            }
        }
        out
    }
}
impl Kind for Schema {
    const ABOUT: &'static str = "Tables of a database with columns, types, keys, and what happens when something is deleted.";
    const RULES: &'static [&'static str] = &["Real names and types from the database.", "Write `references` at the column, then the arrow comes by itself.", "Up to 8 tables to explain something. A complete schema may be larger."];

    fn check(&self) -> Result<(), Wrong> {
        many("tables", &self.tables, 1, 200)?;
        for (i, t) in self.tables.iter().enumerate() {
            many(&format!("tables[{i}].columns"), &t.columns, 1, 200)?;
            many(&format!("tables[{i}].indexes"), &t.indexes, 0, 40)?;
            for (j, c) in t.columns.iter().enumerate() {
                if let Some(r) = c.references.as_ref().filter(|r| !self.tables.iter().any(|t| t.name == **r)) {
                    return Err(unknown(format!("tables[{i}].columns[{j}].references"), r, self.tables.iter().map(|t| &*t.name)));
                }
            }
        }
        let keys: Vec<&str> = self.tables.iter().map(|n| &*n.name).collect();
        check_graph("tables", &keys, ("groups", &self.groups.iter().map(|g| &*g.key).collect::<Vec<_>>()), &self.tables.iter().map(|t| t.group.as_deref()).collect::<Vec<_>>(), &self.arrows())
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let keys: Vec<&str> = self.tables.iter().map(|n| &*n.name).collect();
        let sheets: Vec<Sheet> = self.tables.iter().map(|t| {
            let lines = t.columns.iter().map(|c| {
                let mut chips: Vec<&'static str> = c.flags.iter().take(3).map(|f| match f { Flag::Pk => "PK", Flag::Uq => "UQ", Flag::Nn => "NN" }).collect();
                if c.references.is_some() {
                    chips.push("FK");
                }
                Line { name: c.name.clone(), what: c.what.clone(), strong: c.flags.contains(&Flag::Pk), chips }
            });
            Sheet { name: &t.name, tag: "", lines: lines.collect(), more: &t.indexes, skin: PLAIN.or_focus(t.important) }
        }).collect();
        let arrows = self.arrows();
        let areas: Vec<Around> = self.groups.iter().map(|g| Around { key: &g.key, name: &g.name, icon: None, parent: None, skin: Skin { dash: "4,4", line: Role::Ink.at(0.3), ..AREA } }).collect();
        let spots: Vec<Spot> = self.tables.iter().zip(&sheets).map(|(t, x)| Spot::new(x.size(), t.group.as_ref().map(|g| index(self.groups.iter().map(|x| &*x.key), g)))).collect();
        let laid = lay(&mut s, &spots, &areas, edges(&arrows, &keys), false, P::default());
        draw_arrows(&mut s, &arrows, laid.ways);
        for ((t, x), at) in self.tables.iter().zip(&sheets).zip(laid.boxes) {
            s.name(&t.name, &t.name);
            x.draw(&mut s, &t.name, at);
        }
        only_one_important(&mut s, &self.tables.iter().filter(|n| n.important).map(|n| &*n.name).collect::<Vec<_>>());
        s
    }
}

