//! Answers the methods. Most of what they do is in `cord-core`; what follows from a change is in `follow`.
use crate::{Cord, Cx, Tx, follow, forward, rooms, store::Store, upkeep};
use cord_api::*;
use cord_core::{chats, info, messages, not_found, people, store::Rows, threads};
use twodb_sdk::prelude::*;

/// The codes of the framework mean the same as ours. Nobody hears that something exists that they may not see.
pub fn ours(e: Error) -> Error {
    match &*e.code {
        "not_found" | "forbidden" => not_found(),
        "already_exists" => cord_core::invalid("This id is taken."),
        _ => e,
    }
}
pub async fn run<T: Send + 'static>(cx: &Cx, f: impl FnOnce(&Store) -> Result<T> + Send + 'static) -> Result<T> {
    cx.db().tx(move |tx: &Tx| f(&Store(tx))).await.map_err(ours)
}
pub fn register(r: &mut Registrar<Cord>) {
    macro_rules! methods {
        ($($f:path)*) => {
            $(r.method(async |cx: Cx, request| run(&cx, |s| $f(s, request)).await);)*
        };
    }
    methods! {
        info::get_chat info::receipts
        chats::save_chat chats::remove_member chats::set_admin chats::leave chats::save_mine
        messages::media messages::list messages::send messages::edit messages::delete messages::react messages::star messages::pin messages::starred messages::mark_read
        messages::mark_arrived messages::search
        threads::list threads::follow
        people::save_person people::save_preference
    }
    r.method(async |cx: Cx, _: Start| {
        upkeep::people(&cx).await?;
        run(&cx, |s| info::start(s, rooms::rooms().is_some())).await
    });
    // Somebody may have joined the workspace just now.
    r.method(async |cx: Cx, request: OpenDirect| {
        upkeep::people(&cx).await?;
        run(&cx, |s| chats::open_direct(s, request)).await
    });
    r.method(async |cx: Cx, request: CreateGroup| {
        upkeep::people(&cx).await?;
        run(&cx, |s| chats::create_group(s, request)).await
    });
    r.method(async |cx: Cx, request: AddMembers| {
        upkeep::people(&cx).await?;
        run(&cx, |s| chats::add_members(s, request)).await
    });
    r.method(delete_chat);
    r.method(uploaded);
    r.method(forward::forward);
    r.job(forward::copy_file);
    r.method(post);
    r.method(async |cx: Cx, r: GetMessage| run(&cx, move |s| messages::info(s, r.id)).await);
}

async fn delete_chat(cx: Cx, r: DeleteChat) -> Result<()> {
    run(&cx, move |s| {
        let chat = cord_core::checks::chat_of(s, r.chat)?;
        match &*chat.kind {
            "direct" => Err(cord_core::always_two()),
            _ if !cord_core::checks::is_admin(s, r.chat)? => Err(cord_core::not_admin()),
            _ => Ok(()),
        }
    })
    .await?;
    cx.db().unfiltered("an admin deletes the group").tx(move |tx| follow::delete_group(tx, r.chat)).await
}

async fn uploaded(cx: Cx, r: Uploaded) -> Result<()> {
    let a = run(&cx, move |s| {
        let a = s.get::<AttachmentRow>(&r.attachment)?.ok_or_else(not_found)?;
        if cord_core::checks::message_of(s, a.message_id)?.sender_id == s.user()? { Ok(a) } else { Err(cord_core::not_yours()) }
    })
    .await?;
    let Some(file) = a.file else { return Err(not_found()) };
    cx.files().finish(&a, file).await.map_err(ours)?;
    cx.db().unfiltered("the file of a message is there").tx(move |tx| follow::arrived(tx, a.id)).await
}

/// `via` is set in `follow`, for everything that a plugin writes.
async fn post(cx: Cx, r: Post) -> Result<Id<MessageRow>> {
    let me = cx.user()?;
    let id = r.id.unwrap_or_else(Id::new);
    run(&cx, move |s| messages::send(s, SendMessage { message: text_of(id, r.chat, me, r.text), attachments: vec![] })).await?;
    Ok(id)
}
pub fn text_of(id: Id<MessageRow>, chat: Id<ChatRow>, sender: UserId, text: String) -> MessageRow {
    MessageRow {
        id, chat_id: chat, number: None, thread_id: None, also_in_chat: false, quote_id: None, sender_id: sender, kind: "text".into(), text, call_id: None, notice: Json(None), forwarded: false, via: None,
        sent_at: cord_core::now(), edited_at: None, deleted_at: None,
    }
}
