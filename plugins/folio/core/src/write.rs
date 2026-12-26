//! What a save changes. Nothing is written here: a group either gives all its changes, or none and the reason.
use crate::{BLOCKS, PAGE_BYTES, block::{self, Links}, limit, not_found};
use folio_api::*;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use twodb_contract::prelude::*;

/// A block as it is saved. `content` is in its only form.
#[derive(Debug, Clone, PartialEq, twodb_contract::serde::Serialize, twodb_contract::serde::Deserialize)]
#[serde(crate = "twodb_contract::serde")]
pub struct Block {
    pub id: Id<folio_api::Block>,
    pub kind: String,
    pub depth: u32,
    pub place: String,
    pub content: Value,
    pub version: i64,
    pub edited_by: UserId,
    pub edited_at: i64,
}
impl Block {
    pub fn info(&self) -> BlockInfo {
        BlockInfo { id: self.id, kind: self.kind.clone(), depth: self.depth, place: self.place.clone(), content: self.content.clone(), version: self.version, edited_by: self.edited_by }
    }
    pub fn links(&self) -> Links {
        block::links(&self.kind, &self.content)
    }
    fn says(&self, kind: &str, depth: u32, content: &Value) -> bool {
        self.kind == kind && self.depth == depth && self.content == *content
    }
    /// About as many bytes as it has as JSON.
    fn size(&self) -> i64 {
        block::size(&self.content, 0) as i64
    }
}

/// What the blocks of a page refer to, all together.
#[derive(Debug, Clone, Default)]
pub struct AllLinks {
    pages: BTreeMap<Id<Page>, usize>,
    files: BTreeMap<Id<Attached>, usize>,
    databases: BTreeMap<(Id<Database>, Option<Id<View>>), usize>,
}
impl AllLinks {
    pub fn pages(&self) -> impl Iterator<Item = Id<Page>> {
        self.pages.keys().copied()
    }
    pub fn files(&self) -> impl Iterator<Item = Id<Attached>> {
        self.files.keys().copied()
    }
    pub fn databases(&self) -> impl Iterator<Item = (Id<Database>, Option<Id<View>>)> {
        self.databases.keys().copied()
    }
    fn count(&mut self, l: &Links, more: bool) {
        fn one<K: Ord>(all: &mut BTreeMap<K, usize>, key: K, more: bool) {
            let n = all.get(&key).copied().unwrap_or(0);
            match if more { n + 1 } else { n.saturating_sub(1) } {
                0 => all.remove(&key),
                n => all.insert(key, n),
            };
        }
        l.pages.iter().for_each(|p| one(&mut self.pages, *p, more));
        l.file.into_iter().for_each(|f| one(&mut self.files, f, more));
        l.database.into_iter().for_each(|d| one(&mut self.databases, d, more));
    }
}

/// All blocks of a page.
#[derive(Debug, Clone, Default)]
pub struct Blocks {
    all: BTreeMap<Id<folio_api::Block>, Block>,
    links: AllLinks,
    bytes: i64,
}
impl FromIterator<Block> for Blocks {
    fn from_iter<T: IntoIterator<Item = Block>>(all: T) -> Self {
        let mut b = Blocks::default();
        all.into_iter().for_each(|x| b.put(x));
        b
    }
}
impl Blocks {
    fn put(&mut self, b: Block) {
        self.take(b.id);
        self.bytes += b.size();
        self.links.count(&b.links(), true);
        self.all.insert(b.id, b);
    }
    fn take(&mut self, id: Id<folio_api::Block>) {
        if let Some(old) = self.all.remove(&id) {
            self.bytes -= old.size();
            self.links.count(&old.links(), false);
        }
    }
    pub fn get(&self, id: Id<folio_api::Block>) -> Option<&Block> {
        self.all.get(&id)
    }
    pub fn len(&self) -> usize {
        self.all.len()
    }
    pub fn is_empty(&self) -> bool {
        self.all.is_empty()
    }
    /// As they are on the page. With equal places the id decides.
    pub fn sorted(&self) -> Vec<&Block> {
        let mut all: Vec<_> = self.all.values().collect();
        all.sort_by(|a, b| (&a.place, a.id).cmp(&(&b.place, b.id)));
        all
    }
    /// Everything that can be searched. What a link shows is not part of it, as it changes with the other page.
    pub fn text(&self) -> String {
        let mut all = String::new();
        for b in self.sorted() {
            let t = block::text(&b.kind, &b.content, &|_| None);
            if !t.trim().is_empty() {
                all.push_str(&t);
                all.push('\n');
            }
        }
        all
    }
    /// Everything that the page refers to.
    pub fn links(&self) -> &AllLinks {
        &self.links
    }
    /// Without what the page has already. A page that was linked may be gone for good, and the paragraph around the link can still be
    /// changed and split.
    fn unknown(&self, mut links: Links) -> Links {
        links.pages.retain(|p| !self.links.pages.contains_key(p));
        links.file = links.file.filter(|f| !self.links.files.contains_key(f));
        links.database = links.database.filter(|d| !self.links.databases.contains_key(d));
        links
    }
    pub fn apply(&mut self, steps: &[Step]) {
        for s in steps {
            match s {
                Step::Add(b) | Step::Change(b) => self.put(b.clone()),
                Step::Remove(id) => self.take(*id),
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Step {
    Add(Block),
    Change(Block),
    Remove(Id<folio_api::Block>),
}
impl Step {
    pub fn id(&self) -> Id<folio_api::Block> {
        match self {
            Step::Add(b) | Step::Change(b) => b.id,
            Step::Remove(id) => *id,
        }
    }
}

/// What only the caller knows.
pub trait Around {
    /// Whether a block with this id is on another page, in any space.
    fn elsewhere(&self, id: Id<folio_api::Block>) -> Result<bool>;
    /// Whether these pages, files and databases are there, for this page.
    fn known(&self, links: &Links) -> Result<()>;
}

/// Who writes, when, and the version that changed blocks get. That must be higher than any that was ever on this page, also of blocks that
/// were deleted, or an old edit could fit by accident.
#[derive(Debug, Clone, Copy)]
pub struct Stamp {
    pub by: UserId,
    pub at: i64,
    pub version: i64,
}

/// What a group of changes does. Everything in it, or nothing.
///
/// Whoever did not get a reply sends the same again: what was done already is `Saved` and changes nothing.
pub fn group(on: &Blocks, changes: Vec<BlockChange>, stamp: Stamp, around: &impl Around) -> Result<(Written, Vec<Step>)> {
    let (mut said, mut moved) = (BTreeSet::new(), BTreeSet::new());
    let mut names = vec![];
    for c in &changes {
        let (id, fresh) = match c {
            BlockChange::Add { block } => (block.id, said.insert(block.id)),
            BlockChange::Edit { id, .. } => (*id, said.insert(*id)),
            BlockChange::Delete { id, .. } => (*id, said.insert(*id) & moved.insert(*id)),
            BlockChange::Move { id, .. } => (*id, moved.insert(*id)),
        };
        if !fresh {
            return refused(Error::new("folio.block", "A block is in a group only once, or once and once moved."));
        }
        names.push(id);
    }
    let mut new: BTreeMap<_, Block> = BTreeMap::new();
    let (mut steps, mut fits) = (vec![], true);
    for c in changes {
        match one(on, &mut new, c, stamp, around) {
            Ok(Some(None)) => {}
            Ok(Some(Some(step))) => steps.push(step),
            Ok(None) => fits = false,
            Err(e) if e.code == "internal" => return Err(e),
            Err(e) => return refused(e),
        }
    }
    let named = |id: &Id<folio_api::Block>| on.get(*id);
    if !fits {
        let mut once = BTreeSet::new();
        return Ok((Written::Conflict { now: names.iter().filter(|n| once.insert(**n)).filter_map(named).map(Block::info).collect() }, vec![]));
    }
    // Moved and edited at once is one change of the row.
    let mut last: Vec<Step> = vec![];
    for s in steps {
        match last.iter().position(|l| l.id() == s.id()) {
            Some(i) => last[i] = if matches!(last[i], Step::Add(_)) && let Step::Change(b) = s { Step::Add(b) } else { s },
            None => last.push(s),
        }
    }
    let mut then = on.len() as i64;
    let mut bytes = on.bytes;
    for s in &last {
        let old = on.get(s.id()).map(Block::size);
        match s {
            Step::Add(b) => (then, bytes) = (then + 1, bytes + b.size()),
            Step::Change(b) => bytes += b.size() - old.unwrap_or(0),
            Step::Remove(_) => (then, bytes) = (then - 1, bytes - old.unwrap_or(0)),
        }
    }
    // A page that is too full can still be made smaller.
    if then > BLOCKS as i64 && then > on.len() as i64 {
        return refused(limit(format!("A page has at most {BLOCKS} blocks.")));
    }
    if bytes > PAGE_BYTES && bytes > on.bytes {
        return refused(limit("There is too much text on this page. Put a part of it on another one."));
    }
    let mut once = BTreeSet::new();
    let versions = names.iter().filter(|n| once.insert(**n)).filter_map(|n| match last.iter().find(|s| s.id() == *n) {
        Some(Step::Add(b) | Step::Change(b)) => Some((b.id, b.version)),
        Some(Step::Remove(_)) => None,
        None => named(n).map(|b| (b.id, b.version)),
    });
    Ok((Written::Saved { versions: versions.collect() }, last))
}
fn refused(e: Error) -> Result<(Written, Vec<Step>)> {
    Ok((Written::Refused { code: e.code.into(), message: e.message.into() }, vec![]))
}

/// `None`: somebody else was faster. `Some(None)`: it is like that already.
fn one(on: &Blocks, new: &mut BTreeMap<Id<folio_api::Block>, Block>, c: BlockChange, stamp: Stamp, around: &impl Around) -> Result<Option<Option<Step>>> {
    let present = |new: &BTreeMap<_, Block>, id| new.get(&id).or(on.get(id)).cloned();
    let step = match c {
        BlockChange::Add { block: b } => {
            let content = block::check(&b)?;
            if let Some(old) = on.get(b.id) {
                // Where it is does not matter: somebody may have moved it since.
                return Ok(old.says(&b.kind, b.depth, &content).then_some(None));
            }
            if around.elsewhere(b.id)? {
                return Err(not_found());
            }
            around.known(&on.unknown(block::links(&b.kind, &content)))?;
            Step::Add(Block { id: b.id, kind: b.kind, depth: b.depth, place: b.place, content, version: stamp.version, edited_by: stamp.by, edited_at: stamp.at })
        }
        BlockChange::Edit { id, version, kind, depth, content } => {
            let content = block::normal(&kind, depth, content)?;
            let Some(old) = present(new, id) else { return Ok(None) };
            if old.says(&kind, depth, &content) {
                return Ok(Some(None));
            }
            if old.version != version {
                return Ok(None);
            }
            around.known(&on.unknown(block::links(&kind, &content)))?;
            Step::Change(Block { kind, depth, content, version: stamp.version, edited_by: stamp.by, edited_at: stamp.at, ..old })
        }
        BlockChange::Move { id, place } => {
            crate::place(&place)?;
            let Some(old) = present(new, id) else { return Ok(None) };
            if old.place == place {
                return Ok(Some(None));
            }
            Step::Change(Block { place, ..old })
        }
        BlockChange::Delete { id, version } => match on.get(id) {
            None => return Ok(Some(None)),
            Some(old) if old.version != version => return Ok(None),
            Some(_) => Step::Remove(id),
        },
    };
    if let Step::Add(b) | Step::Change(b) = &step {
        new.insert(b.id, b.clone());
    }
    Ok(Some(Some(step)))
}

/// Makes the page like `old`. Blocks that are the same now are left alone. `taken`: ids that are on another page meanwhile.
pub fn restore(on: &Blocks, old: Vec<Block>, taken: &BTreeSet<Id<folio_api::Block>>, stamp: Stamp) -> Vec<Step> {
    let mut steps = vec![];
    let mut kept = BTreeSet::new();
    for b in old {
        match on.get(b.id) {
            Some(p) => {
                kept.insert(b.id);
                let same = p.says(&b.kind, b.depth, &b.content);
                if !same {
                    steps.push(Step::Change(Block { version: stamp.version, edited_by: stamp.by, edited_at: stamp.at, ..b }));
                } else if p.place != b.place {
                    steps.push(Step::Change(Block { place: b.place, ..p.clone() }));
                }
            }
            None => {
                let id = if taken.contains(&b.id) { Id::new() } else { b.id };
                steps.push(Step::Add(Block { id, version: stamp.version, edited_by: stamp.by, edited_at: stamp.at, ..b }));
            }
        }
    }
    steps.extend(on.all.keys().filter(|id| !kept.contains(id)).map(|id| Step::Remove(*id)));
    steps
}
