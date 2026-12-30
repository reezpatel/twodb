use crate::{Cx, Layers, Tx, diagrams, invalid, line, links, live, not_found, tables::*};
use layers_api::*;
use layers_core::{THEMES, Theme, theme::ROLES};
use std::collections::BTreeSet;
use twodb_sdk::prelude::*;

/// Light or dark like the app.
const DEFAULT: &str = "twodb";
const LISTED: u32 = 500;

pub fn register(r: &mut Registrar<Layers>) {
    r.method(list);
    r.method(create);
    r.method(change);
    r.method(delete);
    r.method(get);
    r.method(preference);
    r.method(prefer);
}
fn preference_of(tx: &Tx) -> Result<Id<PreferenceRow>> {
    Ok(Id::derived("layers.preference", &tx.user()?.to_string()))
}
async fn preference(cx: Cx, _: GetPreference) -> Result<Preference> {
    let theme = cx.db().tx(|tx| Ok::<_, Error>(tx.get::<PreferenceRow>(&preference_of(tx)?)?.map(|p| p.theme))).await?;
    Ok(Preference { theme: theme.unwrap_or_else(|| DEFAULT.into()), themes: themes() })
}
async fn prefer(cx: Cx, r: SavePreference) -> Result<()> {
    colors(&r.theme)?;
    cx.db()
        .tx(move |tx| {
            let id = preference_of(tx)?;
            match tx.get::<PreferenceRow>(&id)? {
                Some(_) => tx.edit(&id, |p: &mut PreferenceRow| p.theme = r.theme).map(drop),
                None => tx.insert(&PreferenceRow { id, theme: r.theme }),
            }
        })
        .await
}

pub fn board(tx: &Tx, id: Id<Board>) -> Result<BoardRow> {
    tx.get::<BoardRow>(&id)?.ok_or_else(not_found)
}
/// One that may be changed.
pub fn open(tx: &Tx, id: Id<Board>) -> Result<BoardRow> {
    let b = board(tx, id)?;
    if b.archived { Err(Error::new("layers.archived", "This board is in the archive. Take it out first, with layers.board.change.")) } else { Ok(b) }
}
pub fn edited(tx: &Tx, id: Id<Board>) -> Result<()> {
    let (me, now) = (tx.user()?, tx.now());
    tx.edit(&id, |b: &mut BoardRow| (b.edited_by, b.edited_at) = (me, now)).map(drop)
}
/// The colors for a picture. `twodb` is light there.
pub fn colors(theme: &str) -> Result<&'static Theme> {
    let id = if theme == DEFAULT { "twodb-light" } else { theme };
    Theme::find(id).ok_or_else(|| invalid(format!("There is no theme \"{theme}\". There are: {DEFAULT}, {}.", THEMES.iter().map(|t| t.id).collect::<Vec<_>>().join(", "))))
}
fn info(tx: &Tx, b: BoardRow) -> Result<BoardInfo> {
    let diagrams = tx.count(DiagramRow::query().filter(DiagramRow::BOARD_ID.eq(b.id)).all_spaces())? as u32;
    let open_comments = tx.count(CommentRow::query().filter(CommentRow::BOARD_ID.eq(b.id)).filter(CommentRow::ANSWER_TO.is_null()).filter(CommentRow::DONE.eq(false)).all_spaces())? as u32;
    let shared = links::allowed(tx)? && !links::of(tx, b.id)?.is_empty();
    let mut spaces = tx.spaces_of::<BoardRow>(&b.id)?;
    spaces.sort();
    Ok(BoardInfo { id: b.id, name: b.name, theme: b.theme, archived: b.archived, spaces, diagrams, open_comments, shared, created_by: b.created_by, created_at: b.created_at, edited_by: b.edited_by, edited_at: b.edited_at })
}
fn name(text: &str) -> Result<String> {
    let t = line("A name", text, 200)?;
    if t.is_empty() { Err(invalid("The board needs a name.")) } else { Ok(t) }
}

async fn list(cx: Cx, r: ListBoards) -> Result<Vec<BoardInfo>> {
    cx.db().tx(move |tx| {
        let all = BoardRow::query().filter(BoardRow::ARCHIVED.eq(r.archived)).order(BoardRow::EDITED_AT.desc()).limit(LISTED);
        let boards = match r.words.filter(|w| !w.trim().is_empty()) {
            None => tx.all(all)?,
            Some(words) => {
                let mut ids: BTreeSet<_> = tx.all(BoardRow::query().search(&*words).order(BoardRow::EDITED_AT.desc()).limit(LISTED))?.into_iter().map(|b| b.id).collect();
                ids.extend(tx.all(DiagramRow::query().search(&*words).order(DiagramRow::EDITED_AT.desc()).limit(LISTED))?.into_iter().map(|d| d.board_id));
                tx.all(all.filter(BoardRow::ID.is_in(ids)))?
            }
        };
        boards.into_iter().map(|b| info(tx, b)).collect()
    }).await
}
async fn create(cx: Cx, r: CreateBoard) -> Result<BoardInfo> {
    let (name, theme) = (name(&r.name)?, r.theme.unwrap_or_else(|| DEFAULT.into()));
    colors(&theme)?;
    let id = r.id.unwrap_or_else(Id::new);
    cx.db().tx(move |tx| {
        // Sent again, because the reply was lost.
        if let Some(b) = tx.get::<BoardRow>(&id)? {
            return info(tx, b);
        }
        let (me, now) = (tx.user()?, tx.now());
        let b = BoardRow { id, name, theme, archived: false, created_by: me, created_at: now, edited_by: me, edited_at: now };
        tx.insert(&b)?;
        info(tx, b)
    }).await
}
async fn change(cx: Cx, r: ChangeBoard) -> Result<BoardInfo> {
    let name = r.name.as_deref().map(name).transpose()?;
    r.theme.as_deref().map(colors).transpose()?;
    if r.spaces.as_ref().is_some_and(Vec::is_empty) {
        return Err(invalid("The board must be in at least one space."));
    }
    cx.db().tx(move |tx| {
        board(tx, r.id)?;
        if let Some(spaces) = &r.spaces {
            tx.set_spaces::<BoardRow>(&r.id, spaces)?;
        }
        let (me, now) = (tx.user()?, tx.now());
        let b = tx.edit(&r.id, |b: &mut BoardRow| {
            b.name = name.unwrap_or_else(|| std::mem::take(&mut b.name));
            b.theme = r.theme.unwrap_or_else(|| std::mem::take(&mut b.theme));
            b.archived = r.archived.unwrap_or(b.archived);
            (b.edited_by, b.edited_at) = (me, now);
        })?;
        live::tell(tx, r.id, News::Board)?;
        info(tx, b)
    }).await
}
async fn delete(cx: Cx, r: DeleteBoard) -> Result<()> {
    let chat = crate::chat::chat_of(r.id)?;
    cx.db().tx(move |tx| {
        board(tx, r.id)?;
        tx.delete::<BoardRow>(&r.id)?;
        let setup = crate::chat::setup_id(Some(r.id));
        if tx.get::<crate::tables::SetupRow>(&setup)?.is_some() {
            tx.delete::<crate::tables::SetupRow>(&setup)?;
        }
        live::gone(tx, r.id)
    }).await?;
    twodb_agent::delete_chat(&cx, chat).await
}
pub fn themes() -> Vec<ThemeInfo> {
    THEMES.iter().map(|t| ThemeInfo { id: t.id.into(), name: t.name.into(), colors: ROLES.iter().map(|(r, n)| (n.to_string(), t.color(*r).into())).collect() }).collect()
}
async fn get(cx: Cx, r: GetBoard) -> Result<BoardContent> {
    cx.db().tx(move |tx| {
        let board = info(tx, board(tx, r.id)?)?;
        let diagrams = diagrams::of(tx, r.id)?.into_iter().map(diagrams::info).collect::<Result<_>>()?;
        Ok(BoardContent { board, diagrams, themes: themes() })
    }).await
}
