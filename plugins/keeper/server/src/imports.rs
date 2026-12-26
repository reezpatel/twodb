//! Owner-authorized, durable import/export jobs and checked download links.
use crate::{Cx, Keeper, Tx, error, not_found, now, store::Store, tables::ImportStateRow};
use keeper_api::*;
use keeper_core::{imports, store::Changes};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Keeper>) {
    r.method(import);
    r.method(status);
    r.method(export);
    r.method(download);
    r.job(run_import);
    r.job(run_export);
}
fn view(row: &ImportStateRow) -> ImportStatus {
    ImportStatus {
        id: row.id,
        state: row.state.clone(),
        total: row.total,
        completed: row.completed,
        failed: row.failed,
        summary: row.summary.0.clone(),
    }
}
async fn owned(cx: &Cx, id: Id<ImportRow>) -> Result<ImportStateRow> {
    let user = cx.user()?;
    cx.db()
        .unfiltered("read only the signed-in owner's import state")
        .get::<ImportStateRow>(id)
        .await?
        .filter(|r| r.owner_id == user)
        .ok_or_else(not_found)
}
async fn import(cx: Cx, r: Import) -> Result<ImportStatus> {
    let user = cx.user()?;
    keeper_core::one_of(&r.format, &["html", "json", "json_v1"], "The import format")?;
    keeper_core::one_of(&r.duplicates, &["preserve", "skip_exact_duplicates"], "The duplicate policy")?;
    if r.content.len() > imports::MAX_IMPORT_BYTES {
        return Err(error("keeper.limit", "Import at most 10 MiB."));
    }
    if let Some(folder) = r.folder {
        let f = cx
            .db()
            .get::<BookmarkFolderRow>(folder)
            .await?
            .filter(|f: &BookmarkFolderRow| f.owner_id == user && !f.archived)
            .ok_or_else(not_found)?;
        let _ = f;
    }
    if let Some(old) = cx.db().unfiltered("idempotent import retry after caller supplied the id").get::<ImportStateRow>(r.id).await? {
        if old.owner_id != user
            || old.operation != "import"
            || old.format != r.format
            || old.input != r.content
            || old.folder_id != r.folder
            || old.duplicates != r.duplicates
        {
            return Err(error("keeper.id_conflict", "This import id already belongs to a different operation."));
        }
        return Ok(view(&old));
    }
    let count = r.content.matches('\n').count().min(u32::MAX as usize) as u32;
    let row = ImportStateRow {
        id: r.id,
        owner_id: user,
        operation: "import".into(),
        format: r.format,
        name: r.name.chars().take(200).collect(),
        state: "pending".into(),
        total: count,
        completed: 0,
        failed: 0,
        summary: Json(ImportSummary::default()),
        folder_id: r.folder,
        duplicates: r.duplicates,
        input: r.content,
        include_archived: false,
        output: None,
        content_hash: String::new(),
        created_at: now(),
    };
    let for_insert = row.clone();
    cx.db()
        .unfiltered("create an owner-authorized import job")
        .tx(move |tx| {
            tx.insert(&for_insert)?;
            tx.enqueue(RunImport { import: r.id }.once(format!("import:{}", r.id)))
        })
        .await?;
    Ok(view(&row))
}
async fn status(cx: Cx, r: GetImport) -> Result<ImportStatus> {
    owned(&cx, r.id).await.map(|r| view(&r))
}
async fn export(cx: Cx, r: Export) -> Result<ImportStatus> {
    let user = cx.user()?;
    keeper_core::one_of(&r.format, &["html", "json", "json_v1"], "The export format")?;
    if let Some(folder) = r.folder {
        cx.db().get::<BookmarkFolderRow>(folder).await?.filter(|f: &BookmarkFolderRow| f.owner_id == user).ok_or_else(not_found)?;
    }
    if let Some(old) = cx.db().unfiltered("idempotent export retry after caller supplied the id").get::<ImportStateRow>(r.id).await? {
        if old.owner_id != user
            || old.operation != "export"
            || old.format != r.format
            || old.folder_id != r.folder
            || old.include_archived != r.include_archived
        {
            return Err(error("keeper.id_conflict", "This export id already belongs to a different operation."));
        }
        return Ok(view(&old));
    }
    let row = ImportStateRow {
        id: r.id,
        owner_id: user,
        operation: "export".into(),
        format: r.format,
        name: "keeper-bookmarks".into(),
        state: "pending".into(),
        total: 0,
        completed: 0,
        failed: 0,
        summary: Json(ImportSummary::default()),
        folder_id: r.folder,
        duplicates: String::new(),
        input: String::new(),
        include_archived: r.include_archived,
        output: None,
        content_hash: String::new(),
        created_at: now(),
    };
    let for_insert = row.clone();
    cx.db()
        .unfiltered("create an owner-authorized export job")
        .tx(move |tx| {
            tx.insert(&for_insert)?;
            tx.enqueue(RunExport { import: r.id }.once(format!("export:{}", r.id)))
        })
        .await?;
    Ok(view(&row))
}
async fn download(cx: Cx, r: DownloadExport) -> Result<AssetLink> {
    let row = owned(&cx, r.id).await?;
    if row.operation != "export" || row.state != "ready" {
        return Err(error("keeper.asset_unavailable", "This export is not ready."));
    }
    let file = row.output.ok_or_else(|| error("keeper.asset_unavailable", "This export has no output file."))?;
    let extension = if row.format == "html" { "html" } else { "json" };
    let name = format!("{}.{}", safe_name(&row.name), extension);
    let url = cx.files().unfiltered("download only an export whose owner was checked").download_link(&row, file, &name).await?;
    Ok(AssetLink { url, expires_at: now() + 5 * 60_000, content_hash: row.content_hash })
}
fn safe_name(name: &str) -> String {
    let value: String = name.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '-' | '_') { c } else { '-' }).take(80).collect();
    if value.is_empty() { "keeper-bookmarks".into() } else { value }
}

async fn run_import(cx: Cx, job: RunImport) -> Result<()> {
    let row = owned(&cx, job.import).await?;
    if row.operation != "import" || matches!(&*row.state, "ready" | "completed_with_errors") {
        return Ok(());
    }
    set_running(&cx, &row).await?;
    let result = perform_import(&cx, &row).await;
    match result {
        Ok(summary) => {
            let completed = summary.created + summary.skipped;
            let total = completed + summary.failed;
            let row = ImportStateRow {
                state: if summary.failed == 0 { "ready".into() } else { "completed_with_errors".into() },
                total,
                completed,
                failed: summary.failed,
                summary: Json(summary),
                ..row
            };
            cx.db()
                .unfiltered("finish the owner's import state")
                .tx(move |tx| tx.edit(&row.id, |old: &mut ImportStateRow| *old = row.clone()).map(drop))
                .await
        }
        Err(e) => {
            let summary = ImportSummary {
                failed: 1,
                errors: vec![ImportError { row: 0, code: e.code.to_string(), message: e.message.into_owned() }],
                ..Default::default()
            };
            let row = ImportStateRow { state: "failed".into(), total: 1, completed: 0, failed: 1, summary: Json(summary), ..row };
            cx.db()
                .unfiltered("record an import failure without raw content")
                .tx(move |tx| tx.edit(&row.id, |old: &mut ImportStateRow| *old = row.clone()).map(drop))
                .await
        }
    }
}
async fn set_running(cx: &Cx, row: &ImportStateRow) -> Result<()> {
    let id = row.id;
    cx.db()
        .unfiltered("start a durable import or export")
        .tx(move |tx| {
            tx.edit(&id, |r: &mut ImportStateRow| {
                if r.state == "pending" {
                    r.state = "running".into();
                }
            })
            .map(drop)
        })
        .await
}
async fn perform_import(cx: &Cx, row: &ImportStateRow) -> Result<ImportSummary> {
    let user = row.owner_id;
    let existing = cx
        .db()
        .unfiltered("exact-duplicate comparison within the owner's private library")
        .all(BookmarkRow::query().filter(BookmarkRow::OWNER_ID.eq(user)))
        .await?;
    let prepared = imports::parse(&row.format, &row.input, &row.duplicates, &existing)?;
    let document = prepared.document;
    let errors = prepared.errors;
    let skipped = prepared.skipped;
    let row_id = row.id;
    let format = row.format.clone();
    let destination = row.folder_id;
    let duplicate_mode = row.duplicates.clone();
    cx.db()
        .unfiltered("apply one validated import transaction for its owner")
        .tx(move |tx| {
            // No partial import: all validation and checked row writes commit together.
            let s = Store(tx);
            let mut folders = BTreeMap::<Vec<String>, Id<BookmarkFolderRow>>::new();
            folders.insert(vec![], destination.unwrap_or(Id::from_bytes([0; 16])));
            let root_placeholder = Id::from_bytes([0; 16]);
            let mut path_of = BTreeMap::<Id<BookmarkFolderRow>, Vec<String>>::new();
            if let Some(root) = destination
                && let Some(folder) = tx.get::<BookmarkFolderRow>(&root)?
            {
                if folder.owner_id != user || folder.archived {
                    return Err(not_found());
                }
                path_of.insert(root, folder_path(tx, folder.id)?);
            }
            let mut sorted_folders = document.folders.clone();
            sorted_folders.sort_by_key(|f| f.path.len());
            for (index, f) in sorted_folders.iter().enumerate() {
                let mut full = destination.and_then(|id| path_of.get(&id).cloned()).unwrap_or_default();
                full.extend(f.path.clone());
                full.push(f.name.clone());
                if full.is_empty() {
                    continue;
                }
                if let Some(existing) = folders.get(&full) {
                    path_of.insert(*existing, full);
                    continue;
                }
                let id = Id::derived("keeper.import.folder", &format!("{row_id}/{index}/{}", full.join("\u{1f}")));
                let parent_path = &full[..full.len() - 1];
                let parent = if destination.is_some()
                    && parent_path == destination.and_then(|id| path_of.get(&id).map(|p| p.as_slice())).unwrap_or(&[])
                {
                    destination
                } else {
                    folders.get(parent_path).copied().filter(|id| *id != root_placeholder)
                };
                let mut full_parent = parent_path.to_vec();
                if destination.is_some() && !full.starts_with(&destination.and_then(|id| path_of.get(&id).cloned()).unwrap_or_default()) {
                    full_parent = full[..full.len() - 1].to_vec();
                }
                let parent = if parent.is_some() {
                    parent
                } else {
                    folders.get(&full_parent).copied().filter(|id| *id != root_placeholder).or(destination)
                };
                let at = f.added_at.unwrap_or_else(now).max(1);
                let folder = BookmarkFolderRow {
                    id,
                    owner_id: user,
                    parent_id: parent,
                    name: f.name.clone(),
                    place: if f.place.is_empty() { "a0".into() } else { f.place.clone() },
                    source: "import".into(),
                    created_at: at,
                    archived: false,
                    previous_parent_id: None,
                    deletion_origin: "normal".into(),
                };
                match tx.get::<BookmarkFolderRow>(&id)? {
                    Some(_) => {}
                    None => {
                        s.insert(&folder)?;
                    }
                }
                folders.insert(full.clone(), id);
                path_of.insert(id, full);
            }
            let mut tags = BTreeMap::<String, Id<BookmarkTagRow>>::new();
            let mut summary = ImportSummary { skipped: skipped as u32, errors, ..Default::default() };
            for (index, b) in document.bookmarks.iter().enumerate() {
                let id = Id::derived("keeper.import.bookmark", &format!("{row_id}/{index}"));
                if tx.get::<BookmarkRow>(&id)?.is_some() {
                    summary.skipped += 1;
                    continue;
                }
                let mut full = destination.and_then(|id| path_of.get(&id).cloned()).unwrap_or_default();
                full.extend(b.path.clone());
                let folder = folders.get(&full).copied().filter(|id| *id != root_placeholder).or(destination);
                if duplicate_mode == "skip_exact_duplicates"
                    && tx
                        .all(BookmarkRow::query().filter(BookmarkRow::OWNER_ID.eq(user)))?
                        .into_iter()
                        .any(|old| old.folder_id == folder && old.url == b.url && old.title == b.title && old.note == b.note)
                {
                    summary.skipped += 1;
                    continue;
                }
                let at = b.added_at.unwrap_or_else(now).max(1);
                let bookmark = BookmarkRow {
                    id,
                    owner_id: user,
                    folder_id: folder,
                    url: b.url.clone(),
                    title: b.title.clone(),
                    note: b.note.clone(),
                    place: "a0".into(),
                    source: "import".into(),
                    created_at: at,
                    added_at: at,
                    archived: false,
                    previous_folder_id: None,
                    deletion_origin: "normal".into(),
                    resolved_title: String::new(),
                    resolved_description: String::new(),
                    site_name: String::new(),
                    fetch_state: "pending".into(),
                    fetched_at: None,
                    has_favicon: false,
                    has_image: false,
                    health_state: "unchecked".into(),
                    health_at: None,
                    final_url: String::new(),
                };
                s.insert(&bookmark)?;
                tx.enqueue(ResolveLink { target: LinkTarget::Bookmark { id }, requested_at: now() }.once(format!("bookmark:{id}")))?;
                summary.created += 1;
                for name in &b.tags {
                    let key = name.to_lowercase();
                    let tag = match tags.get(&key) {
                        Some(id) => *id,
                        None => {
                            let found = tx
                                .all(BookmarkTagRow::query())?
                                .into_iter()
                                .find(|t| t.owner_id == user && t.name.eq_ignore_ascii_case(name));
                            let id = if let Some(tag) = found {
                                tag.id
                            } else {
                                let id = Id::derived("keeper.bookmark_tag", &format!("{user}/{key}"));
                                let tag = BookmarkTagRow { id, owner_id: user, name: name.clone(), color: String::new() };
                                match tx.get::<BookmarkTagRow>(&id)? {
                                    Some(_) => {}
                                    None => {
                                        s.insert(&tag)?;
                                    }
                                }
                                id
                            };
                            tags.insert(key, id);
                            id
                        }
                    };
                    let link = BookmarkTagLinkRow { bookmark_id: id, tag_id: tag, owner_id: user };
                    if tx.get::<BookmarkTagLinkRow>(&(id, tag))?.is_none() {
                        s.insert(&link)?;
                    }
                }
            }
            let _ = format;
            Ok(summary)
        })
        .await
}
fn folder_path(tx: &Tx, id: Id<BookmarkFolderRow>) -> Result<Vec<String>> {
    let mut path = Vec::new();
    let mut at = Some(id);
    let mut seen = BTreeSet::new();
    while let Some(id) = at {
        if !seen.insert(id) {
            return Err(keeper_core::error("keeper.folder_cycle", "The destination tree contains a cycle."));
        }
        let f = tx.get::<BookmarkFolderRow>(&id)?.ok_or_else(not_found)?;
        path.push(f.name);
        at = f.parent_id;
    }
    path.reverse();
    Ok(path)
}

async fn run_export(cx: Cx, job: RunExport) -> Result<()> {
    let row = owned(&cx, job.import).await?;
    if row.operation != "export" || row.state == "ready" {
        return Ok(());
    }
    set_running(&cx, &row).await?;
    let user = row.owner_id;
    let output = cx
        .db()
        .unfiltered("serialize only the owner's authorized private library")
        .tx({
            let row = row.clone();
            move |tx| {
                let folders = tx.all(BookmarkFolderRow::query().filter(BookmarkFolderRow::OWNER_ID.eq(user)))?;
                let bookmarks = tx.all(BookmarkRow::query().filter(BookmarkRow::OWNER_ID.eq(user)))?;
                let tags = tx.all(BookmarkTagRow::query().filter(BookmarkTagRow::OWNER_ID.eq(user)))?;
                let links = tx.all(BookmarkTagLinkRow::query().filter(BookmarkTagLinkRow::OWNER_ID.eq(user)))?;
                let selected = selected_ids(tx, row.folder_id, &folders)?;
                let include = |b: &&BookmarkRow| {
                    (row.include_archived || !b.archived) && (row.folder_id.is_none() || b.folder_id.is_some_and(|f| selected.contains(&f)))
                };
                let chosen: Vec<_> = bookmarks.iter().filter(include).cloned().collect();
                let needed: BTreeSet<_> = chosen.iter().filter_map(|b| b.folder_id).flat_map(|id| ancestor_ids(id, &folders)).collect();
                let chosen_folders: Vec<_> = folders.into_iter().filter(|f| needed.contains(&f.id)).collect();
                let chosen_ids: BTreeSet<_> = chosen.iter().map(|b| b.id).collect();
                let chosen_links: Vec<_> = links.into_iter().filter(|l| chosen_ids.contains(&l.bookmark_id)).collect();
                let document = keeper_core::imports::make_document(&chosen_folders, &chosen, &tags, &chosen_links, user)?;
                let content = if row.format == "html" {
                    keeper_core::imports::export_netscape(&document)
                } else {
                    keeper_core::imports::export_json(&document)?
                };
                Ok::<_, Error>((content, chosen.len() as u32))
            }
        })
        .await?;
    let (content, count) = output;
    let file = row.output.unwrap_or_else(FileId::new);
    let hash = format!("{:x}", Sha256::digest(content.as_bytes()));
    let pending = ImportStateRow { state: "storing".into(), total: count, completed: count, output: Some(file), content_hash: hash, ..row };
    cx.db()
        .unfiltered("reserve output for the owner's export")
        .tx({
            let pending = pending.clone();
            move |tx| tx.edit(&pending.id, |old: &mut ImportStateRow| *old = pending.clone()).map(drop)
        })
        .await?;
    match cx
        .files()
        .unfiltered("store the owner's completed export")
        .save(&pending, file, if pending.format == "html" { "text/html" } else { "application/json" }, content.into_bytes())
        .await
    {
        Err(e) if e.code == "file.already_uploaded" => {}
        result => result?,
    }
    // Only a successfully stored file becomes downloadable. If save fails, the durable job
    // retries while the state remains `storing`, never `ready`.
    cx.db()
        .unfiltered("mark a successfully stored export ready")
        .tx(move |tx| tx.edit(&pending.id, |row: &mut ImportStateRow| row.state = "ready".into()).map(drop))
        .await
}
fn selected_ids(tx: &Tx, root: Option<Id<BookmarkFolderRow>>, folders: &[BookmarkFolderRow]) -> Result<BTreeSet<Id<BookmarkFolderRow>>> {
    let mut selected = BTreeSet::new();
    if let Some(root) = root {
        if tx.get::<BookmarkFolderRow>(&root)?.is_none() {
            return Err(not_found());
        }
        selected.insert(root);
        loop {
            let before = selected.len();
            let children: Vec<_> = folders.iter().filter(|f| f.parent_id.is_some_and(|p| selected.contains(&p))).map(|f| f.id).collect();
            selected.extend(children);
            if selected.len() == before {
                break;
            }
        }
    }
    Ok(selected)
}
fn ancestor_ids(mut id: Id<BookmarkFolderRow>, folders: &[BookmarkFolderRow]) -> BTreeSet<Id<BookmarkFolderRow>> {
    let mut out = BTreeSet::new();
    while out.insert(id) {
        let Some(folder) = folders.iter().find(|f| f.id == id) else { break };
        let Some(parent) = folder.parent_id else { break };
        id = parent;
    }
    out
}
