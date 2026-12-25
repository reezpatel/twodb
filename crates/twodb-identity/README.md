# twodb-identity

Accounts and keys of a server: who somebody is, which workspaces they are in, and what opens them. The server program uses it; plugins do not.

It does not check a passkey or talk to Google itself; [twodb-signin](../twodb-signin/README.md) does. **Whoever calls `sign_in` must have verified the login.**

```rust
use twodb_identity::{Identity, Login, Ticket};
use twodb_workspace::{Keys, Tables, Workspaces};

# async fn example(folder: &std::path::Path) -> Result<(), Box<dyn std::error::Error>> {
let workspaces = Workspaces::open(folder, Tables::default(), Keys::default())?;
let identity = Identity::open(workspaces, "false".parse()?).await?;

// The first user needs the setup code and becomes super admin.
let code = identity.setup_code().await?.expect("there is no user yet");
let login = Login { provider: "https://accounts.google.com".into(), subject: "1234".into(), name: "Asha".into(), verified_email: None, passkey: None };
let asha = identity.sign_in(login, Ticket::Setup(code)).await?;

// The app gets a key for each workspace.
let keys = identity.add_device(&asha.account, None, "Asha's phone", &[asha.open]).await?;
let access = identity.check_key(&keys[0].key).await?;
let invite = identity.invite(&access, None).await?;
# Ok(())
# }
# let folder = tempfile::tempdir().unwrap();
# tokio::runtime::Runtime::new().unwrap().block_on(example(folder.path())).unwrap();
```

## Two kinds of access

| | `Account` | `Access` |
|---|---|---|
| Comes from | Signing in, or `session(token)` for 10 minutes after it | `check_key(key)` |
| Reaches | The account and the server: logins, devices, creating a workspace, super admin | One workspace |
| Stored on the device | Never | In the keychain |

A stolen key opens one workspace. It cannot add a login or reach another workspace.

## Keys

`tdb_<id>_<secret>`. Only a hash of the secret is stored, so each key is shown once.

| Kind | For | Made with |
|---|---|---|
| Device key | An app; one per device and workspace | `add_device` |
| API key | A script | `create_api_key`, which needs a device key |

- Both can do what their user can do in that workspace. An API key cannot invite, remove members or make keys (`interactive_only`).
- **A key with limits** is for a program that others could take the key from. `start_limited_pairing` makes one: which plugins or methods it `calls`, whose synced tables it `reads`, and which of these tables it `changes`. It does not count as a person, so it cannot do what is `interactive_only`, even if its user owns the workspace.
- A key stops working when its user leaves or is removed, or the workspace is deleted.

| Error of `check_key` | What the app should do |
|---|---|
| `key.revoked` | Delete its copy of the workspace. **Only this error means that** |
| `user.disabled` | Keep the data and say so; it may be undone |
| `key.expired`, `key.invalid` | Ask to sign in again |

## Browsers

The hub, the website of the server, has no keys. After signing in, `start_browser` gives a token for its cookie, and `enter` gives the rights of that person in one of their workspaces.

- It ends an hour after it was last used, and 12 hours after signing in.
- `fresh_browser` is for risky changes: it gives `session.confirm` 10 minutes after signing in.
- When it ends, notifications go on: a chat has to reach people who are not looking. `end_browsers` ("sign out everywhere") ends those as well.
- Disabling a user and `twodb admin sign-out` end theirs.

## Who can create an account

`ALLOW_REGISTRATION`:

| Value | New accounts |
|---|---|
| `false` | Only with an invite |
| `true` | Everybody who can reach the server |
| `*@example.com,asha@gmail.com` | These addresses, if the login provider has checked them |
| `/.+@(a\|b)\.com/` | The same, as a regular expression for the whole address |

- The owner of a workspace can add somebody who has an account already with `add_member`, by email address or id. Accounts with only a passkey have no email address.
- **An invite always allows it, and every member can invite.** Each works once and ends after 7 days (at most 30), or when the person who made it leaves.
- The first user needs the setup code, whatever the value is. It is new after each start.
- A login is known by the provider and its fixed id, never by the email address. If the address is already in use, the person must sign in as before and add the new login (`login.email_in_use`). Otherwise somebody could take over an account.

## Workspaces of a user

- Every user has a default workspace. If it is deleted, or they are removed from it, another one takes its place, or a new one.
- A user can own 3 and be in 5.
- Only the owner or a super admin can delete one. The owner cannot delete their only one.

Plugins see the names of users through `cx.members()`. `Identity` tells the workspaces at start, for each new user, and after `rename_user`.

## Super admin

Can see all users and the names of workspaces, disable users, delete workspaces, and make others super admin. **They cannot see the data of a workspace they are not a member of.** If an owner is disabled, a super admin can pick another member as the owner. The server always keeps at least one super admin.

## If somebody cannot sign in any more

- **Recovery codes:** eight, each for one use, from `new_recovery_codes`. Creating new ones ends the earlier ones.
- **Admin commands,** for whoever runs the server. `admin(folder, args)` runs one, also while the server runs. It asks for no sign-in: whoever can read the folder may do all of this.

| Command | What it does |
|---|---|
| `users` | Lists all users |
| `recover <user>` | Gives a code to sign in with once, within an hour |
| `super-admin add <user>`, `super-admin remove <user>` | The last one cannot be removed |
| `sign-out <user>` | Ends all their keys. Their apps then delete their copy of the data |

`<user>` is the id or the email address.

## Pairing

A new device can also be let in by an app that is signed in. The device shows the code of `start_pairing`. The app asks the user about the name from `preview_pairing` before it calls `approve_pairing`: somebody may have talked them into typing in a code. The device then gets a key for the user and workspace of that app. A code lasts 10 minutes.

## Where it is stored

`server.sqlite`, next to the folders of the workspaces.

- The file of each workspace says who its members are. `server.sqlite` has a copy, to find the workspaces of a user. **Always change members through this crate,** not on the `Workspace`: only then are keys revoked.
- If the server stops in the middle of a change, the copy is corrected at the next start.
- **After restoring a backup** of a workspace, start the server again. Keys of people who are not members in the backup are then revoked.

Calls and jobs of disabled users stop at once: the crate tells `Workspaces` who they are.

Call `clean_up()` every hour. It removes old sessions and invites, and after a year revoked keys and entries of the audit log.
