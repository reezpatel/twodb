//! Finding pages by their words.
use crate::{Cx, Folio, here::*, tables::*};
use folio_api::{Found, Page, Search};
use folio_core::text::{Wanted, still_typing};
use std::collections::{BTreeMap, BTreeSet, btree_map::Entry};
use twodb_sdk::{ColumnValue, Value, prelude::*};

const MOST: u32 = 100;

pub fn register(r: &mut Registrar<Folio>) {
    r.search::<TextRow>().text(TextRow::TITLE).text(WordsRow::TEXT);
    r.sql_function("folio_in_title", 2, |v| match v {
        [Value::Text(title), Value::Text(typed)] => Ok(Value::Integer(Wanted::new(typed).all_in(title).into())),
        _ => Err(Error::internal("folio_in_title takes two texts")),
    });
    r.method(search);
}

/// Pages with all words in the title come first, then the rest, the newest of each first.
async fn search(cx: Cx, r: Search) -> Result<Vec<Found>> {
    let (space, typed) = (space(&cx)?, still_typing(&r.typed));
    let count = r.count.clamp(1, MOST);
    // This looks at each title, so nobody has to wait for it.
    let sql = "SELECT id FROM folio__text WHERE home_id = ?1 AND hidden = 0 AND folio_in_title(title, ?2) ORDER BY edited_at DESC, id LIMIT ?3";
    let values = [Value::Text(home_of(space).to_string()), Value::Text(typed.clone()), Value::Integer(count.into())];
    let titles = cx.read(move |r| r.query(sql, &values)).await?;
    run(&cx, move |h| {
        let titles = titles.into_iter().flatten().map(Id::from_value).collect::<Result<Vec<Id<TextRow>>>>()?;
        let here = || TextRow::query().filter(TextRow::HOME_ID.eq(h.home)).filter(TextRow::HIDDEN.eq(false)).order(TextRow::EDITED_AT.desc());
        // Asked again, as they were read before this transaction.
        let mut found = h.tx.all(here().filter(TextRow::ID.is_in(titles)))?;
        if found.len() < count as usize {
            let known: BTreeSet<_> = found.iter().map(|t| t.id).collect();
            found.extend(h.tx.all(here().search(typed.clone()).limit(count))?.into_iter().filter(|t| !known.contains(&t.id)));
        }
        found.truncate(count as usize);
        let (words, mut names, mut all) = (Wanted::new(&typed), BTreeMap::new(), vec![]);
        for t in found {
            let Some(page) = h.tx.get::<PageRow>(&t.page_id)? else { continue };
            let text = h.tx.get::<WordsRow>(&t.id)?.map_or(String::new(), |w| w.text);
            all.push(Found { id: page.id, title: page.title, icon: page.icon, path: path(h, page.parent_id, &mut names)?, part: words.part(&text) });
        }
        Ok(all)
    })
    .await
}

type Names = BTreeMap<Id<Page>, (String, Option<Id<Page>>)>;
/// Many of the pages found are next to each other, so each one above them is read once.
fn path(h: &Here, mut next: Option<Id<Page>>, names: &mut Names) -> Result<Vec<String>> {
    let mut path = vec![];
    while let Some(id) = next {
        if let Entry::Vacant(e) = names.entry(id) {
            let Some(p) = h.tx.get::<PageRow>(&id)? else { break };
            e.insert((p.title, p.parent_id));
        }
        path.push(names[&id].0.clone());
        next = names[&id].1;
    }
    path.reverse();
    Ok(path)
}
