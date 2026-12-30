//! What agents read: the guide, icons, a board as text or as a picture.
use crate::{Cx, Layers, Tx, boards, diagrams, invalid, slow, tables::{BoardRow, CommentRow, DiagramRow}};
use base64::{Engine, engine::general_purpose::STANDARD};
use layers_api::*;
use layers_core::{TYPES, Theme, Type, text::WEB_FONTS, board::{Placed, board_svg}, icons, png::png};
use serde_json::{Value, json};
use twodb_sdk::{ContractInfo, prelude::*, schemars::{SchemaGenerator, generate::SchemaSettings}};

const HOW: &str = "\
1. Choose a type from `types` by what the reader must understand, not by what is easy. \
2. Call layers.guide with `kind` (and `form`) for its rules, the JSON schema of `data`, and an example. \
3. Draw with layers.diagram.put, e.g. {\"board\": \"<id>\", \"key\": \"checkout\", \"kind\": \"architecture\", \"title\": \"How checkout works\", \"data\": {..}, \
\"text\": \"Markdown beside it\", \"label\": \"First draft\", \"agent\": \"Claude Code\"}. A form goes into `data`: {\"form\": \"stacked\", ..}. \
Never give positions: everything is placed for you. \
4. The reply has `findings`: what does not look good. It is checked every time, so an empty list means it looks good. Correct them, then look at it with layers.picture. \
To change a diagram send only what is different, with the same keys. Parts are found by `key` (or `id`), arrows without one by `from` and `to`, others by `name`. \
A new part comes after the one you sent before it, else at the end. A field with null is removed, `remove` takes parts away with their arrows, `replace` starts anew. \
An arrow is called `from->to` if it has no key. \
Undo with layers.change.undo and the `change` of the reply, bring it back with layers.change.redo. Older ones are in layers.change.list; `next` says which can be undone or brought back now. \
Each diagram has its own changes; if one request needs several, give them the same new `request`, and undo with `whole` takes them all. \
People write what they want in comments: layers.comment.list has the open ones with the part they are about. Change the diagram, then layers.comment.finish with a short answer. \
Keep names short, mark at most two parts as important, and rather make two diagrams than a crowded one. Ids of icons come from layers.icon.search.";

/// From the contract, so none is forgotten. Those that agents cannot call, or do not need, are left out.
fn methods() -> Vec<MethodGuide> {
    let settings = SchemaSettings::draft2020_12();
    let (mut input, mut output) = (SchemaGenerator::new(settings.clone().for_deserialize()), SchemaGenerator::new(settings.for_serialize()));
    let all: Vec<_> = Contract::METHODS.iter().filter(|m| m.public && !m.interactive && !m.stream && m.name != "layers.board.get").map(|m| (m.name, (m.schemas)(&mut input, &mut output))).collect();
    let types = input.take_definitions(false);
    all.into_iter().map(|(name, s)| {
        let request = s.request.as_value();
        let request = request["$ref"].as_str().and_then(|r| types.get(r.rsplit('/').next().unwrap_or(r))).unwrap_or(request);
        let needed: Vec<&str> = request["required"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        let others = request["properties"].as_object().into_iter().flat_map(|p| p.keys()).filter(|k| !needed.contains(&&***k)).map(|k| format!("{k}?"));
        let fields = needed.iter().map(|k| k.to_string()).chain(others).collect();
        MethodGuide { method: name.into(), fields, about: request["description"].as_str().unwrap_or_default().replace('\n', " ") }
    }).collect()
}

pub fn register(r: &mut Registrar<Layers>) {
    r.method(guide);
    r.method(search_icons);
    r.method(describe);
    r.method(picture);
    r.method(export);
}

pub async fn guide(_: Cx, r: ReadGuide) -> Result<Guide> {
    let detail = match &r.kind {
        None => None,
        Some(kind) => {
            let t = Type::choose(kind, &json!({ "form": r.form.clone().unwrap_or_default() })).map_err(|w| invalid(w.why))?;
            Some(TypeGuide { rules: t.rules.iter().map(|r| r.to_string()).collect(), schema: t.schema(), example: serde_json::from_str(t.example).map_err(Error::internal)? })
        }
    };
    let kind = r.kind.map(|k| k.replace('_', "-"));
    let types = TYPES.iter().filter(|t| kind.as_ref().is_none_or(|k| t.id == k)).map(|t| TypeInfo { kind: t.id.into(), form: t.form.into(), name: t.name.into(), about: t.about.into() }).collect();
    if detail.is_some() {
        return Ok(Guide { how: String::new(), methods: vec![], types, detail });
    }
    Ok(Guide { how: HOW.into(), methods: methods(), types, detail })
}
pub async fn search_icons(_: Cx, r: SearchIcons) -> Result<Vec<String>> {
    let most = r.most.unwrap_or(20).min(100) as usize;
    slow(move || icons::search(&r.words, most).into_iter().map(|i| i.id()).collect()).await
}

fn cut(text: &str, most: usize) -> String {
    let short: String = text.chars().take(most).collect();
    if short.len() < text.len() { short + " …" } else { short }
}
pub async fn describe(cx: Cx, r: Describe) -> Result<String> {
    let key = r.key.clone();
    let (board, comments, all) = cx.db().tx(move |tx| Ok::<_, Error>((boards::board(tx, r.board)?, tx.count(CommentRow::query().filter(CommentRow::BOARD_ID.eq(r.board)).filter(CommentRow::ANSWER_TO.is_null()).filter(CommentRow::DONE.eq(false)).all_spaces())?, match &r.key {
        Some(k) => vec![diagrams::find(tx, r.board, k)?],
        None => diagrams::of(tx, r.board)?,
    }))).await?;
    let mut o = format!("# {}\n", board.name);
    if board.archived {
        o += "This board is in the archive.\n";
    }
    if comments > 0 {
        o += &format!("Open comments: {comments}, see layers.comment.list.\n");
    }
    if all.is_empty() {
        o += "There are no diagrams yet.\n";
    }
    for d in all {
        let s = diagrams::state(&d)?;
        let form = s.data.get("form").and_then(Value::as_str).map(|f| format!(", form {f}")).unwrap_or_default();
        o += &format!("\n## {}\nkey: {}, type: {}{form}\n", if s.title.is_empty() { &d.key } else { &s.title }, d.key, s.kind);
        if key.is_none() {
            o += &format!("Shows: {}\n", cut(&d.words, 600));
            if !s.text.trim().is_empty() {
                o += &format!("Text: {}\n", cut(&s.text.replace('\n', " "), 400));
            }
            continue;
        }
        o += &format!("\nData:\n{}\n", serde_json::to_string_pretty(&s.data).map_err(Error::internal)?);
        for f in diagrams::draw(d.id, &s).await?.findings {
            o += &format!("\nDoes not look good: {}\n", f.text);
        }
        if !s.text.trim().is_empty() {
            o += &format!("\nText beside it:\n{}\n", s.text);
        }
    }
    Ok(o)
}

/// A board with one of its diagrams, or with all.
pub struct Shown {
    pub board: BoardRow,
    pub all: Vec<DiagramRow>,
    whole: bool,
}
pub fn shown(tx: &Tx, board: Id<Board>, key: Option<&str>) -> Result<Shown> {
    let row = boards::board(tx, board)?;
    let all = match key {
        Some(k) => vec![diagrams::find(tx, board, k)?],
        None => diagrams::of(tx, board)?,
    };
    Ok(Shown { board: row, all, whole: key.is_none() })
}
fn title(d: &DiagramRow) -> &str {
    if d.title.is_empty() { &d.key } else { &d.title }
}
impl Shown {
    fn svg(&self, theme: &Theme) -> String {
        let drawn: Vec<String> = self.all.iter().map(|d| theme.paint(&d.svg)).collect();
        if !self.whole {
            return drawn.into_iter().next().unwrap_or_default();
        }
        let placed: Vec<Placed> = self.all.iter().zip(&drawn).map(|(d, svg)| Placed { at: diagrams::at(d), title: title(d), svg }).collect();
        board_svg(&self.board.name, &placed, theme)
    }
    fn theme(&self, asked: Option<&str>) -> Result<&'static Theme> {
        boards::colors(asked.unwrap_or(&self.board.theme))
    }
    pub async fn png(self, theme: Option<&str>, most: u32) -> Result<Vec<u8>> {
        let theme = self.theme(theme)?;
        slow(move || png(&self.svg(theme), 2.0, most)).await?.ok_or_else(|| Error::internal("a saved drawing cannot be made into a picture"))
    }
    pub async fn file(self, format: Format, theme: Option<&str>) -> Result<Exported> {
        let theme = self.theme(theme)?;
        slow(move || {
            let (kind, text) = match format {
                Format::Svg => ("image/svg+xml", with_fonts(&self.svg(theme))),
                Format::Markdown => ("text/markdown", {
                    let parts = self.all.iter().map(|d| format!("## {}\n\n{}\n", title(d), d.text.trim()));
                    std::iter::once(format!("# {}\n", self.board.name)).chain(parts).collect::<Vec<_>>().join("\n")
                }),
                Format::Json => ("application/json", {
                    let all = self.all.iter().map(|d| {
                        let s = diagrams::state(d)?;
                        Ok(json!({ "key": d.key, "kind": s.kind, "title": s.title, "text": s.text, "data": s.data }))
                    }).collect::<Result<Vec<_>>>()?;
                    serde_json::to_string_pretty(&json!({ "name": self.board.name, "diagrams": all })).map_err(Error::internal)?
                }),
            };
            Ok(Exported { kind: kind.into(), text })
        }).await?
    }
}
/// The fonts it uses are inside, as other programs do not have them.
fn with_fonts(svg: &str) -> String {
    let used = WEB_FONTS.iter().filter(|(family, weight, _)| svg.contains(&format!("font-family=\"'{family}'")) && (*weight == 400 || svg.contains("font-weight=\"600\"")));
    let faces: String = used.map(|(family, weight, file)| format!("@font-face{{font-family:'{family}';font-weight:{weight};src:url(data:font/woff2;base64,{}) format('woff2')}}", STANDARD.encode(file))).collect();
    match svg.find('>') {
        Some(end) if !faces.is_empty() => format!("{}<style>{faces}</style>{}", &svg[..=end], &svg[end + 1..]),
        _ => svg.into(),
    }
}

pub async fn picture(cx: Cx, r: GetPicture) -> Result<Picture> {
    let shown = cx.db().tx(move |tx| shown(tx, r.board, r.key.as_deref())).await?;
    let bytes = shown.png(r.theme.as_deref(), r.pixels.unwrap_or(1600).clamp(64, 4096)).await?;
    Ok(Picture { kind: "image/png".into(), data: STANDARD.encode(bytes) })
}
async fn export(cx: Cx, r: Export) -> Result<Exported> {
    let shown = cx.db().tx(move |tx| shown(tx, r.board, r.key.as_deref())).await?;
    shown.file(r.format, r.theme.as_deref()).await
}
