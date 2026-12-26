//! What agents read: the guide, icons, a board as text or as a picture.
use crate::{Cx, Layers, boards, diagrams, invalid, slow, tables::DiagramRow};
use base64::{Engine, engine::general_purpose::STANDARD};
use layers_api::*;
use layers_core::{TYPES, Type, board::{Placed, board_svg}, icons, png::png};
use serde_json::{Value, json};
use twodb_sdk::prelude::*;

const HOW: &str = "Call layers.guide with `kind` (and `form`) for the rules, the JSON schema and an example of a type. \
Choose the type by what the reader must understand, not by what is easy. \
Draw with layers.diagram.put. Never give positions: everything is placed for you. \
Give every part a short `key`. To change a diagram send only what is different, with the same keys. \
Put `form` into `data`, e.g. {\"form\": \"stacked\", ..}. \
The reply has findings: things that do not look good. Correct them, then look at the result with layers.picture. \
Keep names short, mark at most two parts as important, and rather make two diagrams than a crowded one. \
Ids of icons come from layers.icon.search. Write longer explanations as Markdown in `text`.";

pub fn register(r: &mut Registrar<Layers>) {
    r.method(guide);
    r.method(search_icons);
    r.method(describe);
    r.method(picture);
}

async fn guide(_: Cx, r: ReadGuide) -> Result<Guide> {
    let detail = match &r.kind {
        None => None,
        Some(kind) => {
            let t = Type::choose(kind, &json!({ "form": r.form.clone().unwrap_or_default() })).map_err(|w| invalid(w.why))?;
            Some(TypeGuide { rules: t.rules.iter().map(|r| r.to_string()).collect(), schema: t.schema(), example: serde_json::from_str(t.example).map_err(Error::internal)? })
        }
    };
    let kind = r.kind.map(|k| k.replace('_', "-"));
    let types = TYPES.iter().filter(|t| kind.as_ref().is_none_or(|k| t.id == k)).map(|t| TypeInfo { kind: t.id.into(), form: t.form.into(), name: t.name.into(), about: t.about.into() }).collect();
    Ok(Guide { how: HOW.into(), types, detail })
}
async fn search_icons(_: Cx, r: SearchIcons) -> Result<Vec<String>> {
    let most = r.most.unwrap_or(20).min(100) as usize;
    slow(move || icons::search(&r.words, most).into_iter().map(|i| i.id()).collect()).await
}

fn cut(text: &str, most: usize) -> String {
    let short: String = text.chars().take(most).collect();
    if short.len() < text.len() { short + " …" } else { short }
}
async fn describe(cx: Cx, r: Describe) -> Result<String> {
    let key = r.key.clone();
    let (board, all) = cx.db().tx(move |tx| Ok::<_, Error>((boards::board(tx, r.board)?, match &r.key {
        Some(k) => vec![diagrams::find(tx, r.board, k)?],
        None => diagrams::of(tx, r.board)?,
    }))).await?;
    let mut o = format!("# {}\n", board.name);
    if board.archived {
        o += "This board is in the archive.\n";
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

async fn picture(cx: Cx, r: GetPicture) -> Result<Picture> {
    let most = r.pixels.unwrap_or(1600).clamp(64, 4096);
    let whole = r.key.is_none();
    let (board, all): (_, Vec<DiagramRow>) = cx.db().tx(move |tx| Ok::<_, Error>((boards::board(tx, r.board)?, match &r.key {
        Some(k) => vec![diagrams::find(tx, r.board, k)?],
        None => diagrams::of(tx, r.board)?,
    }))).await?;
    let theme = boards::colors(r.theme.as_deref().unwrap_or(&board.theme))?;
    let bytes = slow(move || {
        let drawn: Vec<String> = all.iter().map(|d| theme.paint(&d.svg)).collect();
        let svg = if whole {
            let placed: Vec<Placed> = all.iter().zip(&drawn).map(|(d, svg)| Placed { at: diagrams::at(d), title: if d.title.is_empty() { &d.key } else { &d.title }, svg }).collect();
            board_svg(&board.name, &placed, theme)
        } else {
            drawn.into_iter().next().unwrap_or_default()
        };
        png(&svg, 2.0, most)
    }).await?.ok_or_else(|| Error::internal("a saved drawing cannot be made into a picture"))?;
    Ok(Picture { kind: "image/png".into(), data: STANDARD.encode(bytes) })
}
