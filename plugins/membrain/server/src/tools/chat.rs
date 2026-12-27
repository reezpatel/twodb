//! What Nora says in the middle of her work, with pictures and buttons.
use super::{Who, commands, plugins};
use crate::{messages, missing, same, tables::*, wrong};
use membrain_api::*;
use membrain_core::words::line;
use schemars::JsonSchema;
use serde::Deserialize;
use twodb_sdk::prelude::*;

const MOST_BUTTONS: usize = 6;
const LARGEST_FILE: usize = 5 << 20;

#[derive(Deserialize, JsonSchema)]
pub struct Send {
    /// Simple Markdown: bold, italic, code, lists, links, and `<@id>`.
    text: String,
    /// Ids of images that are in this conversation.
    #[serde(default)]
    images: Vec<String>,
    /// Paths of pictures on the machine for commands, e.g. a chart that you made there.
    #[serde(default)]
    image_files: Vec<String>,
    #[serde(default)]
    buttons: Vec<NewButton>,
}
/// `text` and one of the others.
#[derive(Deserialize, JsonSchema)]
pub struct NewButton {
    /// One to four words.
    text: String,
    /// The user says this to you.
    reply: Option<String>,
    /// Opens a page of the web.
    address: Option<String>,
    /// Opens the Niri with this id.
    niri: Option<String>,
    /// Opens the surface with this id.
    surface: Option<String>,
    /// Calls this method of a plugin once, without you.
    tool: Option<String>,
    /// For `tool`, complete.
    input: Option<serde_json::Value>,
    /// For `tool`: names of spaces, if not all of yours are meant.
    #[serde(default)]
    spaces: Vec<String>,
}
async fn button(who: &Who, b: NewButton) -> Result<KeptButton> {
    let text = line(&b.text, 40);
    if text.is_empty() {
        return Err(wrong("A button needs a `text`."));
    }
    let id = |t: &str| t.trim().parse::<Id<()>>().map_err(|_| wrong(format!("`{t}` is no id.")));
    let mut spaces = vec![];
    let does = match (b.reply, b.address, b.niri, b.surface, b.tool) {
        (Some(t), None, None, None, None) => Does::Reply { text: if t.trim().is_empty() { text.clone() } else { t } },
        (None, Some(a), None, None, None) if ["https://", "http://", "mailto:"].iter().any(|s| a.starts_with(s)) => Does::Open { address: a },
        (None, Some(_), ..) => return Err(wrong("The address of a button must begin with https://.")),
        (None, None, Some(n), None, None) => {
            let n = who.cx.db().get::<NiriRow>(same(id(&n)?)).await?.ok_or_else(missing)?;
            Does::OpenNiri { niri: n.id }
        }
        (None, None, None, Some(s), None) => {
            let s = who.cx.db().get::<SurfaceRow>(same(id(&s)?)).await?.ok_or_else(missing)?;
            Does::OpenSurface { surface: s.id }
        }
        (None, None, None, None, Some(tool)) => {
            let input = b.input.unwrap_or_else(|| serde_json::json!({}));
            plugins::find(who, &tool)?;
            who.cx.as_agent()?.check(&tool, input.clone())?;
            spaces = plugins::spaces(who, &b.spaces).await?;
            if spaces.is_empty() {
                spaces = who.cx.scope().spaces.clone();
            }
            Does::Call { tool, input: Json(input) }
        }
        _ => return Err(wrong("A button needs exactly one of `reply`, `address`, `niri`, `surface` and `tool`.")),
    };
    Ok(KeptButton { info: Button { text, does, state: PressState::Ready, error: None }, spaces })
}
fn kind_of(b: &[u8]) -> Option<&'static str> {
    match b {
        [0x89, b'P', b'N', b'G', ..] => Some("image/png"),
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        [b'G', b'I', b'F', b'8', ..] => Some("image/gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        _ => None,
    }
}
async fn from_machine(who: &Who, path: &str) -> Result<Id<Image>> {
    if !who.commands {
        return Err(wrong("You have no machine for commands, so there are no files."));
    }
    let bytes = commands::read_file(who, path, LARGEST_FILE).await?;
    let kind = kind_of(&bytes).ok_or_else(|| wrong(format!("`{path}` is no PNG, JPEG, WebP or GIF.")))?;
    let row = ImageRow { id: Id::new(), user_id: who.user, name: line(path.rsplit('/').next().unwrap_or(path), 100), file: FileId::new(), arrived: true };
    who.cx.db().insert(&row).await?;
    who.cx.files().save(&row, row.file, kind, bytes).await?;
    Ok(row.id)
}
pub async fn send(who: Who, q: Send) -> Result<String> {
    let text = q.text.trim().to_owned();
    if q.buttons.len() > MOST_BUTTONS {
        return Err(wrong(format!("A message can have {MOST_BUTTONS} buttons.")));
    }
    if text.is_empty() && q.images.is_empty() && q.image_files.is_empty() {
        return Err(wrong("The message is empty."));
    }
    let (mut buttons, mut images) = (vec![], vec![]);
    for b in q.buttons {
        buttons.push(button(&who, b).await?);
    }
    for i in q.images {
        let i = who.cx.db().get::<ImageRow>(i.trim().parse().map_err(|_| wrong(format!("`{i}` is no id of an image.")))?).await?;
        images.push(i.filter(|i| i.arrived).ok_or_else(missing)?.id);
    }
    for f in q.image_files.iter().take(10) {
        images.push(from_machine(&who, f).await?);
    }
    who.cx
        .db()
        .tx(move |tx| {
            let mut n = messages::nora(tx)?;
            n.sent = true;
            messages::say(tx, &mut n, text, |m| (m.images, m.buttons) = (Json(images), Json(buttons)))?;
            messages::put(tx, n)
        })
        .await?;
    Ok(format!("Sent. If there is nothing more to say, end with only `{}`.", crate::changed::NOTHING))
}
