//! Answers the methods of `api`.
use crate::{Server, api::*, rpc::{RISKY, Who}};
use futures_util::future::BoxFuture;
use serde_json::Value;
use std::{collections::HashMap, future::Future, time::Duration};
use twodb_contract::{ContractInfo, Error, FileId, Method, Result, WorkspaceId};
use twodb_identity as id;
use twodb_kernel::{FileOf, PushAddress};
use twodb_sdk::ImageSize;

/// What came with a call.
pub(crate) struct From<'a> {
    pub who: &'a Who,
    pub workspace: Option<WorkspaceId>,
    pub session: Option<&'a str>,
}
type Answer = Box<dyn for<'a> Fn(Server, From<'a>, Value) -> BoxFuture<'a, Result<Value>> + Send + Sync>;
#[derive(Default)]
pub(crate) struct Methods(HashMap<&'static str, Answer>);

/// What every key can do, also one with limits.
const ALWAYS: &[&str] = &["kernel.me", "kernel.members", "kernel.plugins", "kernel.spaces", "kernel.sign_out"];
/// `method` can also be the id of a plugin, for its addresses.
pub(crate) fn may_call(by: &id::Access, method: &str) -> Result<()> {
    match by.limits() {
        Some(l) if !l.can_call(method) => Err(Error::new("key.limited", "This key cannot do this.")),
        _ => Ok(()),
    }
}

fn days(n: u32) -> Duration {
    Duration::from_secs(n as u64 * 24 * 3600)
}
async fn answer<M: Method<Error = Error>>(reply: impl Future<Output = Result<M::Output>>) -> Result<Value> {
    serde_json::to_value(reply.await?).map_err(Error::internal)
}

impl Methods {
    pub fn get(&self, name: &str) -> Option<&Answer> {
        self.0.get(name)
    }

    /// With a key.
    fn key<M, R>(&mut self, f: impl Fn(Server, id::Access, M) -> R + Copy + Send + Sync + 'static)
    where
        M: Method<Contract = Contract, Error = Error>,
        R: Future<Output = Result<M::Output>> + Send,
    {
        self.add::<M>(Box::new(move |s, from, params| {
            Box::pin(async move {
                let by = s.access(from.who, from.workspace).await?;
                if !ALWAYS.contains(&M::NAME) {
                    may_call(&by, M::NAME)?;
                }
                answer::<M>(f(s, by, twodb_sdk::runtime::read_params(params)?)).await
            })
        }));
    }
    /// With an account session, or in the hub.
    fn session<M, R>(&mut self, f: impl Fn(Server, id::Account, M) -> R + Copy + Send + Sync + 'static)
    where
        M: Method<Contract = Contract, Error = Error>,
        R: Future<Output = Result<M::Output>> + Send,
    {
        self.add::<M>(Box::new(move |s, from, params| {
            Box::pin(async move {
                let by = match (from.session, from.who) {
                    (Some(token), _) => s.0.identity.session(token).await?,
                    (None, Who::Browser(token)) => s.0.identity.browser(token).await?,
                    _ => return Err(Error::new("session.required", "Please sign in again for this.")),
                };
                answer::<M>(f(s, by, twodb_sdk::runtime::read_params(params)?)).await
            })
        }));
    }
    fn add<M: Method>(&mut self, f: Answer) {
        assert!(self.0.insert(M::NAME, f).is_none(), "{} is there twice", M::NAME);
    }

    pub fn new() -> Self {
        let mut m = Methods::default();
        m.key(|s, by, _: Me| async move {
            let user = s.0.identity.user(by.user()).await?;
            let w = s.workspace(by.workspace())?.info().await?;
            let is_owner = w.owner == user.id;
            Ok(MeInfo { user: user.id, name: user.name, super_admin: user.super_admin, workspace: w.id, workspace_name: w.name, is_owner })
        });
        m.key(|s, by, _: Members| async move {
            let all = s.0.identity.members(&by).await?.into_iter();
            Ok(all.map(|m| Member { user: m.user, name: m.name, joined: m.joined, is_owner: m.is_owner, disabled: m.disabled }).collect())
        });
        m.key(|s, by, r: AddMember| async move { s.0.identity.add_member(&by, &r.who).await });
        m.key(|s, by, r: RemoveMember| async move { s.0.identity.remove_member(&by, r.user).await });
        m.key(|s, _, _: Plugins| async move {
            Ok(s.0.kernel.plugins().into_iter().map(|p| PluginInfo { id: p.id.into(), version: p.version.into(), enabled: p.enabled }).collect())
        });
        m.key(|s, by, _: Spaces| async move {
            Ok(s.workspace(by.workspace())?.spaces().await?.into_iter().map(|x| Space { id: x.id, name: x.name }).collect())
        });
        m.key(|s, by, r: CreateSpace| async move { s.workspace(by.workspace())?.create_space(by.user(), &r.name).await });
        m.key(|s, by, r: RenameSpace| async move { s.workspace(by.workspace())?.rename_space(by.user(), r.space, &r.name).await });
        m.key(|s, by, r: PreviewDeleteSpace| async move {
            let lost = s.workspace(by.workspace())?.delete_space_preview(by.user(), r.space).await?;
            Ok(lost.into_iter().map(|l| LostRows { plugin: l.plugin.into(), table: l.table.into(), rows: l.rows }).collect())
        });
        m.key(|s, by, r: DeleteSpace| async move { s.workspace(by.workspace())?.delete_space(by.person()?, r.space).await });
        m.key(|s, by, r: RenameWorkspace| async move { s.workspace(by.workspace())?.rename(by.person()?, &r.name).await });
        m.key(|s, by, r: HandOver| async move { s.0.identity.hand_over(&by, r.user).await });
        m.key(|s, by, r: CreateInvite| async move {
            let new = s.0.identity.invite(&by, r.days.map(days)).await?;
            let link = format!("{}/sign-in#invite={}", s.0.public_url, new.code);
            Ok(NewInvite { id: new.id, code: new.code, link, expires: new.expires })
        });
        m.key(|s, by, _: Invites| async move {
            Ok(s.0.identity.invites(&by).await?.into_iter().map(|i| Invite { id: i.id, by: i.by, expires: i.expires }).collect())
        });
        m.key(|s, by, r: WithdrawInvite| async move { s.0.identity.withdraw_invite(&by, r.invite).await });
        m.key(|s, by, r: CreateApiKey| async move {
            let new = s.0.identity.create_api_key(&by, &r.name, r.days.map(days)).await?;
            Ok(NewApiKey { id: new.id, key: new.key })
        });
        m.key(|s, by, _: ApiKeys| async move {
            let all = s.0.identity.api_keys(&by).await?.into_iter();
            Ok(all.map(|k| ApiKey { id: k.id, name: k.name, created: k.created, expires: k.expires, used: k.used }).collect())
        });
        m.key(|s, by, r: RevokeApiKey| async move { s.0.identity.revoke_api_key(&by, r.key).await });
        m.key(|s, by, r: FileUploadLink| async move { s.0.kernel.upload_link(file_of(&by, r.table, r.key, r.file)?, r.size, &r.kind).await });
        m.key(|s, by, r: FileFinish| async move { s.0.kernel.upload_finished(file_of(&by, r.table, r.key, r.file)?).await });
        m.key(|s, by, r: FileDownloadLink| async move {
            let image = r.image.map(|i| match i {
                ImageVersion::Small => ImageSize::Small,
                ImageVersion::Large => ImageSize::Large,
            });
            s.0.kernel.download_link(file_of(&by, r.table, r.key, r.file)?, &r.name, image).await
        });
        m.key(|s, by, r: PreviewPairing| async move { s.0.identity.preview_pairing(&by, &r.code).await });
        m.key(|s, by, r: ApprovePairing| async move { s.0.identity.approve_pairing(&by, &r.code).await });
        m.key(|s, _, _: PushKey| async move { s.0.kernel.push_key().await });
        m.key(|s, by, r: AddPush| async move {
            let a = PushAddress { address: r.address, public: r.public, secret: r.secret };
            s.0.kernel.add_push(by.person()?, by.workspace(), &r.plugin, a).await
        });
        m.key(|s, by, r: RemovePush| async move { s.0.kernel.remove_push(by.person()?, by.workspace(), &r.plugin, r.address).await });
        m.key(|s, by, _: SignOut| async move { s.0.identity.sign_out(&by).await });

        m.session(|s, by, _: Account| async move {
            let i = &s.0.identity;
            let logins = i.logins(&by).await?.into_iter();
            let devices = i.devices(&by).await?.into_iter();
            let homes = i.homes(&by).await?.into_iter();
            Ok(AccountInfo {
                user: user(i.user(by.user()).await?),
                logins: logins.map(|l| Login { provider: l.provider, subject: l.subject, email: l.email, created: l.created }).collect(),
                devices: devices.map(|d| Device { id: d.id, name: d.name, used: d.used, workspaces: d.workspaces }).collect(),
                workspaces: homes.map(|h| Home { id: h.id, name: h.name, is_owner: h.is_owner, is_default: h.is_default }).collect(),
                recovery_codes: i.recovery_codes_left(&by).await? as u32,
            })
        });
        m.session(|s, by, r: RenameAccount| async move { s.0.identity.rename_user(&by, &r.name).await });
        m.session(|s, by, _: NewRecoveryCodes| async move { s.0.identity.new_recovery_codes(&by).await });
        m.session(|s, by, r: RemoveLogin| async move { s.0.identity.unlink_login(&by, &r.provider, &r.subject).await });
        m.session(|s, by, r: RevokeDevice| async move { s.0.identity.revoke_device(&by, r.device).await });
        m.session(|s, by, r: SetDefaultWorkspace| async move { s.0.identity.set_default(&by, r.workspace).await });
        m.session(|s, by, r: CreateWorkspace| async move { s.0.identity.create_workspace(&by, &r.name).await });
        m.session(|s, by, r: DeleteWorkspace| async move { s.0.identity.delete_workspace(&by, r.workspace).await });
        m.add::<EndSession>(Box::new(|s, from, _| {
            Box::pin(async move {
                s.0.identity.end_session(from.session.unwrap_or_default());
                Ok(Value::Null)
            })
        }));

        m.session(|s, by, _: Users| async move { Ok(s.0.identity.users(&by).await?.into_iter().map(user).collect()) });
        m.session(|s, by, r: SetSuperAdmin| async move { s.0.identity.set_super_admin(&by, r.user, r.on).await });
        m.session(|s, by, r: SetUserDisabled| async move { s.0.identity.set_disabled(&by, r.user, r.on).await });
        m.session(|s, by, _: Workspaces| async move {
            let all = s.0.identity.all_workspaces(&by).await?.into_iter();
            Ok(all.map(|w| WorkspaceSummary { id: w.id, name: w.name, owner: w.owner, members: w.members as u32 }).collect())
        });
        m.session(|s, by, r: ReplaceOwner| async move { s.0.identity.replace_owner(&by, r.workspace, r.user).await });
        m.session(|s, by, r: SetFileLimit| async move {
            let about = format!("{} {}", r.workspace, r.bytes.map_or("none".into(), |b| b.to_string()));
            s.0.identity.admin_action(&by, "file_limit.changed", about).await?;
            s.workspace(r.workspace)?.set_file_limit(r.bytes).await
        });
        m.session(|s, by, r: SetPlugin| async move {
            s.0.identity.admin_action(&by, if r.enabled { "plugin.enabled" } else { "plugin.disabled" }, &r.plugin).await?;
            s.0.kernel.set_plugin_enabled(&r.plugin, r.enabled).await
        });
        m.session(|s, by, r: FailedJobs| async move {
            s.0.identity.admin_action(&by, "failed_jobs.seen", r.workspace).await?;
            let all = s.workspace(r.workspace)?.failed_jobs().await?.into_iter();
            Ok(all.map(|j| FailedJob { id: j.id, plugin: j.plugin, name: j.name, tries: j.tries, error: j.error, ended: j.ended }).collect())
        });
        m.session(|s, by, r: RetryJob| async move {
            s.0.identity.admin_action(&by, "job.retried", format!("{} {}", r.job, r.workspace)).await?;
            found(s.workspace(r.workspace)?.retry_job(r.job).await?)
        });
        m.session(|s, by, r: DropJob| async move {
            s.0.identity.admin_action(&by, "job.dropped", format!("{} {}", r.job, r.workspace)).await?;
            found(s.workspace(r.workspace)?.drop_failed_job(r.job).await?)
        });
        m.session(|s, by, _: Log| async move {
            Ok(s.0.identity.audit(&by).await?.into_iter().map(|e| LogEntry { at: e.at, by: e.by, what: e.what, about: e.about }).collect())
        });
        assert!(RISKY.iter().all(|r| m.0.contains_key(r)));
        for known in Contract::METHODS {
            assert!(m.0.contains_key(known.name), "{} has no answer", known.name);
        }
        m
    }
}

impl Server {
    fn workspace(&self, id: WorkspaceId) -> Result<twodb_workspace::Workspace> {
        self.0.kernel.workspaces().get(id)
    }
}
fn user(u: id::UserInfo) -> User {
    User { id: u.id, name: u.name, email: u.email, created: u.created, super_admin: u.super_admin, disabled: u.disabled }
}
fn found(yes: bool) -> Result<()> {
    if yes { Ok(()) } else { Err(Error::new("job.not_found", "There is no such failed job.")) }
}
/// Only for apps: scripts do not sync, so they use the methods of the plugin.
fn file_of(by: &id::Access, table: String, key: Vec<String>, file: FileId) -> Result<FileOf> {
    Ok(FileOf { user: by.person()?, workspace: by.workspace(), table, key, file })
}
