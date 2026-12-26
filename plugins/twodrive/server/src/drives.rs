use crate::{Cx, TwoDrive, Tx, access::*, tables::*, util::*};
use twodb_sdk::prelude::*;
use twodrive_api::*;

pub fn register(r: &mut Registrar<TwoDrive>) {
    r.method(start);
    r.method(list);
    r.method(create);
    r.method(rename);
    r.method(delete_drive);
    r.method(recover_drive);
    r.method(admin_recover_drive);
    r.method(usage);
}

fn personal_id(user: UserId) -> Id<Drive> {
    Id::derived("twodrive.my_files", &user.to_string())
}

pub fn root_for(drive: &DriveRow, me: UserId, now: i64) -> NodeRow {
    NodeRow {
        id: Id::derived("twodrive.root", &drive.id.to_string()),
        drive_id: drive.id,
        parent_id: None,
        kind: "root".into(),
        name: String::new(),
        name_key: String::new(),
        name_scoped: false,
        file_id: None,
        pending_file_id: None,
        size: 0,
        mime: String::new(),
        created_by: me,
        created_at: now,
        updated_by: me,
        updated_at: now,
        trashed_with: None,
        trashed_at: None,
        trash_parent: None,
        state: "ready".into(),
        mount_path: None,
        mount_fingerprint: None,
    }
}

pub fn ensure_personal(tx: &Tx, me: UserId) -> Result<DriveRow> {
    let id = personal_id(me);
    if let Some(drive) = tx.get::<DriveRow>(&id)? {
        return Ok(drive);
    }
    if !tx.is_member(me)? {
        return Err(not_found());
    }
    if tx
        .first(
            DriveRow::query().filter(DriveRow::KIND.eq("personal")).filter(DriveRow::OWNER_ID.eq(me)).filter(DriveRow::STATE.ne("removed")),
        )?
        .is_some()
    {
        return Err(Error::internal("a member has more than one personal drive"));
    }
    let at = tx.now();
    let drive = DriveRow {
        id,
        name_key: "my files".into(),
        kind: "personal".into(),
        owner_id: me,
        name: "My Files".into(),
        state: "active".into(),
        created_by: me,
        created_at: at,
        updated_at: at,
    };
    tx.insert(&drive)?;
    tx.insert(&root_for(&drive, me, at))?;
    Ok(drive)
}

pub fn totals(tx: &Tx, drive_id: Id<Drive>) -> Result<(u64, u64)> {
    let nodes = tx.all(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(drive_id)))?;
    let mut bytes = 0u64;
    let mut files = 0u64;
    for n in nodes.into_iter().filter(|n| n.kind == "file" && n.state == "ready") {
        bytes = bytes.saturating_add(size(n.size)?);
        files += 1;
    }
    Ok((bytes, files))
}

pub fn drive_info(tx: &Tx, drive: DriveRow, role: Role) -> Result<DriveInfo> {
    let root =
        tx.first(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(drive.id)).filter(NodeRow::PARENT_ID.is_null()))?.ok_or_else(not_found)?;
    let (bytes, files) = totals(tx, drive.id)?;
    Ok(DriveInfo {
        id: drive.id,
        kind: drive_kind(&drive.kind),
        name: drive.name,
        role: role.info(),
        state: drive_state(&drive.state),
        root_id: root.id,
        bytes,
        files,
        read_only: drive.kind == "mount"
            && tx
                .first(crate::mounts::MountRow::query().filter(crate::mounts::MountRow::DRIVE_ID.eq(drive.id)))?
                .is_none_or(|mount| mount.mode != "rw" || mount.state == "removed"),
    })
}

async fn start(cx: Cx, _: Start) -> Result<StartInfo> {
    let me = cx.user()?;
    let owner = cx.workspace_owner().await? == me;
    let admin = cx.caller_origin() == Origin::SuperAdmin;
    let limits = cx.file_limits();
    let mounts_available = cx.mounts().is_ok();
    let mount_roots = cx.mounts().map(|mounts| mounts.roots()).unwrap_or_default();
    run(&cx, move |tx| {
        let own = ensure_personal(tx, me)?;
        let mut infos = vec![];
        for drive in tx.all(DriveRow::query())? {
            let role = root_role(tx, &drive, me)?;
            if role.view() {
                infos.push(drive_info(tx, drive, role)?);
            }
        }
        infos.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.id.cmp(&b.id)));
        let my_files = infos.iter().find(|d| d.id == own.id).cloned().expect("own drive is accessible");
        Ok(StartInfo {
            my_files,
            drives: infos,
            mounts_available,
            mount_roots,
            max_page_size: MAX_PAGE as u32,
            max_file_bytes: Some(limits.one_file),
            upload_concurrency: 3,
            can_admin_mounts: admin,
            can_recover_drives: owner || admin,
        })
    })
    .await
}

async fn list(cx: Cx, r: ListDrives) -> Result<Vec<DriveInfo>> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        let mut out = vec![];
        for drive in tx.all(DriveRow::query())? {
            if r.kind.as_ref().is_some_and(|k| *k != drive_kind(&drive.kind)) {
                continue;
            }
            let role = root_role(tx, &drive, me)?;
            if role.view() {
                out.push(drive_info(tx, drive, role)?);
            }
        }
        out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.id.cmp(&b.id)));
        Ok(out)
    })
    .await
}

async fn create(cx: Cx, r: CreateSharedDrive) -> Result<DriveInfo> {
    let me = cx.user()?;
    let (name, key) = normalize_name(&r.name)?;
    run(&cx, move |tx| {
        crate::idempotency::run(tx, me, <CreateSharedDrive as twodb_contract::Request>::NAME, r.operation_key.clone(), &r, || {
            if !tx.is_member(me)? {
                return Err(not_found());
            }
            if tx
                .first(
                    DriveRow::query()
                        .filter(DriveRow::KIND.eq("shared"))
                        .filter(DriveRow::NAME_KEY.eq(key.clone()))
                        .filter(DriveRow::STATE.ne("removed")),
                )?
                .is_some()
            {
                return Err(conflict("A shared drive already has this name."));
            }
            let at = tx.now();
            let drive = DriveRow {
                id: Id::new(),
                name_key: key,
                kind: "shared".into(),
                owner_id: me,
                name,
                state: "active".into(),
                created_by: me,
                created_at: at,
                updated_at: at,
            };
            tx.insert(&drive)?;
            tx.insert(&root_for(&drive, me, at))?;
            drive_info(tx, drive, Role::Manage)
        })
    })
    .await
}

async fn rename(cx: Cx, r: RenameDrive) -> Result<DriveInfo> {
    let me = cx.user()?;
    let (name, key) = normalize_name(&r.name)?;
    run(&cx, move |tx| {
        crate::idempotency::run(tx, me, <RenameDrive as twodb_contract::Request>::NAME, r.operation_key.clone(), &r, || {
            let mut drive = tx.get::<DriveRow>(&r.drive_id)?.ok_or_else(not_found)?;
            if drive.kind == "mount" {
                return Err(unavailable());
            }
            if drive.kind != "personal" && drive.kind != "shared" {
                return Err(not_found());
            }
            let role = drive_role(tx, &drive, me, tx.is_member(me)?);
            if !role.manage() {
                return if role.view() { Err(forbidden()) } else { Err(not_found()) };
            }
            if drive.kind == "personal" {
                return Err(invalid("My Files has a fixed product name."));
            }
            let other = tx.first(
                DriveRow::query()
                    .filter(DriveRow::KIND.eq("shared"))
                    .filter(DriveRow::NAME_KEY.eq(key.clone()))
                    .filter(DriveRow::STATE.ne("removed")),
            )?;
            if other.is_some_and(|d| d.id != drive.id) {
                return Err(conflict("A shared drive already has this name."));
            }
            drive.name = name;
            drive.name_key = key;
            drive.updated_at = tx.now();
            tx.edit::<DriveRow>(&drive.id, |d| {
                d.name = drive.name.clone();
                d.name_key = drive.name_key.clone();
                d.updated_at = drive.updated_at;
            })?;
            drive_info(tx, drive, role)
        })
    })
    .await
}

async fn usage(cx: Cx, _: Usage) -> Result<UsagePage> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        if !tx.is_member(me)? {
            return Err(not_found());
        }
        let members = tx.members()?;
        let mut items = vec![];
        let mut total_bytes = 0u64;
        let mut total_files = 0u64;
        for drive in tx.all(DriveRow::query())? {
            if drive.state == "removed" {
                continue;
            }
            let nodes = tx.all(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(drive.id)))?;
            let mut bytes = 0u64;
            let mut files = 0u64;
            let mut active_bytes = 0u64;
            let mut trash_bytes = 0u64;
            let mut pending_bytes = 0u64;
            for node in nodes.iter().filter(|node| node.kind == "file") {
                let size = size(node.size)?;
                if node.state == "pending" {
                    pending_bytes += size;
                    continue;
                }
                if node.state != "ready" {
                    continue;
                }
                bytes += size;
                files += 1;
                if node.trashed_with.is_some() {
                    trash_bytes += size;
                } else {
                    active_bytes += size;
                }
            }
            total_bytes += bytes;
            total_files += files;
            let kind = drive_kind(&drive.kind);
            let (id, name, manager_name) = if drive.kind == "personal" {
                (
                    drive.owner_id.to_string(),
                    members
                        .iter()
                        .find(|member| member.user == drive.owner_id)
                        .map(|member| member.name.clone())
                        .unwrap_or_else(|| "Workspace member".into()),
                    None,
                )
            } else {
                (
                    drive.id.to_string(),
                    drive.name.clone(),
                    members.iter().find(|member| member.user == drive.owner_id).map(|member| member.name.clone()),
                )
            };
            items.push(UsageRow {
                id,
                kind,
                name,
                bytes,
                files,
                active_bytes,
                trash_bytes,
                pending_bytes,
                manager_name,
                state: Some(drive_state(&drive.state)),
            });
        }
        items.sort_by(|a, b| format!("{:?}", a.kind).cmp(&format!("{:?}", b.kind)).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        Ok(UsagePage { items, next: None, total_bytes, total_files })
    })
    .await
}

fn delete_drive(cx: Cx, r: DeleteDrive) -> impl Future<Output = Result<()>> + Send {
    async move {
        let me = cx.user()?;
        run(&cx, move |tx| {
            crate::idempotency::run(tx, me, <DeleteDrive as twodb_contract::Request>::NAME, r.operation_key.clone(), &r, || {
                let drive = tx
                    .get::<DriveRow>(&r.drive_id)?
                    .filter(|drive| drive.kind == "shared" && drive.state == "active")
                    .ok_or_else(not_found)?;
                if drive.owner_id != me {
                    return Err(forbidden());
                }
                if !r.delete_contents || r.confirmation != format!("DELETE {}", drive.name) {
                    return Err(invalid("Type the exact drive deletion confirmation."));
                }
                tx.edit::<DriveRow>(&drive.id, |drive| {
                    drive.state = "disabling".into();
                    drive.updated_at = tx.now();
                })?;
                let nodes = tx.all(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(drive.id)))?;
                crate::tree::delete_roots(tx, nodes)?;
                for link in tx.all(PublicLinkRow::query().filter(PublicLinkRow::DRIVE_ID.eq(drive.id)))? {
                    tx.delete::<PublicLinkRow>(&link.id)?;
                }
                tx.edit::<DriveRow>(&drive.id, |drive| {
                    drive.state = "removed".into();
                    drive.updated_at = tx.now();
                })?;
                Ok(())
            })
        })
        .await
    }
}

fn recover_drive(cx: Cx, r: RecoverDrive) -> impl Future<Output = Result<DriveInfo>> + Send {
    async move { recover(cx, r.drive_id, r.new_manager, r.operation_key).await }
}
fn admin_recover_drive(cx: Cx, r: AdminRecoverDrive) -> impl Future<Output = Result<DriveInfo>> + Send {
    async move { recover(cx, r.drive_id, r.new_manager, r.operation_key).await }
}
async fn recover(cx: Cx, drive_id: Id<Drive>, manager: UserId, key: String) -> Result<DriveInfo> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        crate::idempotency::validate(&key)?;
        let drive =
            tx.get::<DriveRow>(&drive_id)?.filter(|drive| drive.kind == "shared" && drive.state != "removed").ok_or_else(not_found)?;
        if !tx.is_member(manager)? {
            return Err(invalid("Choose an active workspace member as the new manager."));
        }
        tx.edit::<DriveRow>(&drive.id, |drive| {
            drive.owner_id = manager;
            drive.updated_at = tx.now();
        })?;
        info!(drive = %drive.id, old_manager = %drive.owner_id, new_manager = %manager, actor = %me, "twodrive shared drive recovered");
        drive_info(tx, drive, Role::Manage)
    })
    .await
}
