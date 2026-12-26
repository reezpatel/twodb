//! Threads and who follows them.
use crate::{
    checks::message_of,
    info::{message_infos, mine, not_sent, unread_in_thread},
    page, read_token,
    store::{Changes, Rows},
    token,
};
use cord_api::*;
use twodb_contract::prelude::*;

fn followed(s: &impl Rows) -> Result<Vec<MyThreadRow>> {
    s.all(MyThreadRow::query().filter(MyThreadRow::USER_ID.eq(s.user()?)).filter(MyThreadRow::FOLLOWS.eq(true)))
}
/// How many threads that the user follows have something new.
pub fn with_news(s: &impl Rows) -> Result<u32> {
    let mut n = 0;
    for t in followed(s)? {
        n += (unread_in_thread(s, t.message_id, t.read)? > 0) as u32;
    }
    Ok(n)
}

pub fn list(s: &impl Rows, r: ListThreads) -> Result<MessagePage> {
    let after = r.after.as_deref().map(read_token::<MessageRow>).transpose()?;
    let mine = mine(s)?;
    let mut all = vec![];
    for t in followed(s)? {
        let cleared = mine.get(&t.chat_id).map_or(0, |m| m.cleared);
        let new = not_sent(s, MessageRow::THREAD_ID.eq(t.message_id))?.into_iter().next();
        let last = new.map_or_else(|| s.first(MessageRow::query().filter(MessageRow::THREAD_ID.eq(t.message_id)).order(MessageRow::NUMBER.desc())), |m| Ok(Some(m)))?;
        // Followed by hand, before anybody answered.
        let Some(last) = last.map_or_else(|| s.get(&t.message_id), |m| Ok(Some(m)))? else { continue };
        if last.number.is_none_or(|n| n > cleared) && !(r.unread && unread_in_thread(s, t.message_id, t.read)? == 0) {
            all.push((last.sent_at, t.message_id));
        }
    }
    all.sort_by(|a, b| b.cmp(a));
    all.retain(|t| after.is_none_or(|a| *t < a));
    let count = page(r.count);
    let next = (all.len() > count).then(|| token(all[count - 1].0, all[count - 1].1));
    all.truncate(count);
    let mut tops = vec![];
    for (_, id) in all {
        tops.push(message_of(s, id)?);
    }
    Ok(MessagePage { messages: message_infos(s, tops)?, more_before: next.is_some(), more_after: false, next })
}

pub fn follow(s: &impl Changes, r: FollowThread) -> Result<()> {
    let (me, m) = (s.user()?, message_of(s, r.message)?);
    match s.get::<MyThreadRow>(&(me, m.id))? {
        Some(_) => s.edit(&(me, m.id), |t: &mut MyThreadRow| t.follows = r.on).map(drop),
        None => {
            // What was there before is not new.
            let last = s.first(MessageRow::query().filter(MessageRow::THREAD_ID.eq(m.id)).order(MessageRow::NUMBER.desc()))?;
            s.insert(&MyThreadRow { user_id: me, message_id: m.id, chat_id: m.chat_id, follows: r.on, read: last.and_then(|l| l.number).unwrap_or(0) })
        }
    }
}
