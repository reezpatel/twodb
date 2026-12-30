//! What people want to have changed, for agents to read.
use crate::{Cx, Layers, Tx, boards, diagrams, invalid, limit, live, not_found, tables::*};
use layers_api::*;
use layers_core::merge;
use serde_json::Value;
use std::collections::HashMap;
use twodb_sdk::prelude::*;

/// Of each board, with answers.
const MOST: u64 = 1_000;
const LONGEST: usize = 5_000;

pub fn register(r: &mut Registrar<Layers>) {
    r.method(list);
    r.method(add);
    r.method(finish);
    r.method(delete);
}
fn text(t: &str) -> Result<String> {
    let t = t.trim().replace("\r\n", "\n");
    match t.chars().count() {
        0 => Err(invalid("A comment needs a text.")),
        n if n > LONGEST => Err(limit(format!("A comment has at most {LONGEST} letters."))),
        _ => Ok(t),
    }
}
fn comment(tx: &Tx, id: Id<Comment>) -> Result<CommentRow> {
    tx.get::<CommentRow>(&id)?.ok_or_else(not_found)
}
fn room(tx: &Tx, board: Id<Board>) -> Result<()> {
    if tx.count(CommentRow::query().filter(CommentRow::BOARD_ID.eq(board)).all_spaces())? >= MOST { Err(limit(format!("A board has at most {MOST} comments."))) } else { Ok(()) }
}

pub async fn list(cx: Cx, r: ListComments) -> Result<Vec<CommentInfo>> {
    cx.db().tx(move |tx| {
        boards::board(tx, r.board)?;
        let all = tx.all(CommentRow::query().filter(CommentRow::BOARD_ID.eq(r.board)).order(CommentRow::AT.asc()).order(CommentRow::ID.asc()).all_spaces())?;
        let (answers, mut comments): (Vec<_>, Vec<_>) = all.into_iter().partition(|c| c.answer_to.is_some());
        comments.retain(|c| r.done || !c.done);
        let mut data: HashMap<String, Value> = HashMap::new();
        for d in diagrams::of(tx, r.board)? {
            if comments.iter().any(|c| c.part.is_some() && c.key.as_ref() == Some(&d.key)) {
                data.insert(d.key.clone(), diagrams::state(&d)?.data);
            }
        }
        Ok(comments.into_iter().map(|c| {
            let about = c.part.as_ref().zip(c.key.as_ref()).and_then(|(p, k)| merge::find(data.get(k)?, p).cloned());
            let answers = answers.iter().filter(|a| a.answer_to == Some(c.id)).map(|a| Answer { id: a.id, text: a.text.clone(), by: a.made_by, agent: a.agent.clone(), at: a.at }).collect();
            CommentInfo { id: c.id, key: c.key, part: c.part, part_name: c.part_name, about, text: c.text, by: c.made_by, agent: c.agent, at: c.at, done: c.done, answers }
        }).collect())
    }).await
}
pub async fn add(cx: Cx, r: AddComment) -> Result<()> {
    let (text, agent, me) = (text(&r.text)?, diagrams::agent(&cx, &r.agent)?, cx.user()?);
    let id = r.id.unwrap_or_else(Id::new);
    cx.db().tx(move |tx| {
        boards::open(tx, r.board)?;
        // Sent again, because the reply was lost.
        if let Some(c) = tx.get::<CommentRow>(&id)? {
            return if (c.board_id, c.made_by) == (r.board, me) { Ok(()) } else { Err(not_found()) };
        }
        room(tx, r.board)?;
        let mut new = CommentRow { id, board_id: r.board, answer_to: r.answer_to, key: r.key, part: r.part, part_name: String::new(), text, made_by: me, agent, at: tx.now(), done: false };
        if let Some(to) = new.answer_to {
            let c = comment(tx, to)?;
            if c.board_id != r.board || c.answer_to.is_some() {
                return Err(not_found());
            }
            (new.key, new.part) = (None, None);
        } else if let Some(k) = &new.key {
            let d = diagrams::find(tx, r.board, k)?;
            if let Some(p) = &new.part {
                let data = diagrams::state(&d)?.data;
                let part = merge::find(&data, p).ok_or_else(|| Error::new("layers.not_found", format!("There is no part \"{p}\" in the diagram \"{k}\".")))?;
                new.part_name = merge::name(part).unwrap_or_else(|| p.clone());
            }
        } else if new.part.is_some() {
            return Err(invalid("With `part`, the `key` of the diagram is needed."));
        }
        tx.insert(&new)?;
        live::tell(tx, r.board, News::Comments)
    }).await
}
pub async fn finish(cx: Cx, r: FinishComment) -> Result<()> {
    let answer = if r.text.trim().is_empty() { None } else { Some(text(&r.text)?) };
    let (agent, me) = (diagrams::agent(&cx, &r.agent)?, cx.user()?);
    cx.db().tx(move |tx| {
        let c = comment(tx, r.id)?;
        boards::open(tx, c.board_id)?;
        if c.answer_to.is_some() {
            return Err(invalid("This is an answer. Finish the comment it belongs to."));
        }
        if let Some(text) = answer {
            room(tx, c.board_id)?;
            tx.insert(&CommentRow { id: Id::new(), board_id: c.board_id, answer_to: Some(c.id), key: None, part: None, part_name: String::new(), text, made_by: me, agent, at: tx.now(), done: false })?;
        }
        tx.edit(&c.id, |c: &mut CommentRow| c.done = r.done)?;
        live::tell(tx, c.board_id, News::Comments)
    }).await
}
async fn delete(cx: Cx, r: DeleteComment) -> Result<()> {
    let me = cx.user()?;
    cx.db().tx(move |tx| {
        let c = comment(tx, r.id)?;
        boards::open(tx, c.board_id)?;
        if c.made_by != me {
            return Err(Error::new("layers.not_yours", "Only who wrote a comment can delete it."));
        }
        for a in tx.all(CommentRow::query().filter(CommentRow::ANSWER_TO.eq(Some(c.id))).all_spaces())? {
            tx.delete::<CommentRow>(&a.id)?;
        }
        tx.delete::<CommentRow>(&c.id)?;
        live::tell(tx, c.board_id, News::Comments)
    }).await
}
