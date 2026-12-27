#![doc = include_str!("../README.md")]
mod contract;
mod manifest;
mod plugin;
mod table;

use proc_macro::TokenStream;

/// Makes a struct a request: `#[method("example.create", public)]`.
///
/// | Setting | Meaning |
/// |---|---|
/// | `public` | Apps, scripts and API keys can call it too |
/// | `allow_system` | It can be called when there is no user |
/// | `stream` | It gives back many pieces: `impl Streams` instead of `impl Returns` |
/// | `interactive_only` | Only a person can call it: no API keys, jobs or AI |
/// | `only = "super_admin"` | The same, and only for a super admin, or for the `workspace_owner` |
/// | `spaces = "none"` | Overrides the plugin's setting: `none`, `single` or `multi` |
/// | `tool = "read"` | It changes nothing, so an AI may call it again after a crash. `tool = false`: no AI can call it |
#[proc_macro_attribute]
pub fn method(settings: TokenStream, item: TokenStream) -> TokenStream {
    contract::method(settings.into(), item.into()).unwrap_or_else(syn::Error::into_compile_error).into()
}

/// Makes a struct a job: `#[job("example.index", retry = 5, minutes = 10)]`.
///
/// `retry` is how often it is tried again, `minutes` how long one try may take. These are the defaults.
/// `agent`: it mostly waits for an AI model, so any number of them runs at the same time and takes no place from other jobs.
/// Jobs may wait for a long time, so later versions may only add optional fields.
#[proc_macro_attribute]
pub fn job(settings: TokenStream, item: TokenStream) -> TokenStream {
    contract::job(settings.into(), item.into()).unwrap_or_else(syn::Error::into_compile_error).into()
}

/// Makes a struct an event: `#[event("example.created")]`. Put ids in it, not private content.
#[proc_macro_attribute]
pub fn event(settings: TokenStream, item: TokenStream) -> TokenStream {
    contract::event(settings.into(), item.into()).unwrap_or_else(syn::Error::into_compile_error).into()
}

/// For types that are part of a request or reply.
#[proc_macro_attribute]
pub fn data(settings: TokenStream, item: TokenStream) -> TokenStream {
    contract::data(settings.into(), item.into()).unwrap_or_else(syn::Error::into_compile_error).into()
}

/// Makes an enum the error type of a contract. Each variant needs a comment; callers see it as
/// the message. A variant `Other` is added for everything else, so `?` works on any call.
#[proc_macro_attribute]
pub fn contract_error(settings: TokenStream, item: TokenStream) -> TokenStream {
    contract::error(settings.into(), item.into()).unwrap_or_else(syn::Error::into_compile_error).into()
}

/// Makes a struct the row of a table: `#[table(sync, visible = "owner", owner = "user_id")]`.
///
/// | Setting | Meaning |
/// |---|---|
/// | `visible` | Required. `workspace`, `owner`, `members(MemberRow, column)`, `parent(ParentRow, column)` or `server` |
/// | `owner` | The column with the user a row belongs to |
/// | `sync` | Apps have it offline |
/// | `spaces` | Rows are in one or more spaces |
///
/// Columns can be marked with `#[id]`, `#[index]`, `#[merge(max)]` and `#[merge(sum)]`.
#[proc_macro_attribute]
pub fn table(settings: TokenStream, item: TokenStream) -> TokenStream {
    table::table(settings.into(), item.into()).unwrap_or_else(syn::Error::into_compile_error).into()
}

/// Creates the plugin's type from its manifest: `plugin!(Example, "../plugin.toml");`
///
/// The path starts at the folder of the crate. In tests the manifest can be written in place:
/// `plugin!(Example, inline = "id = \"example\"");`
#[proc_macro]
pub fn plugin(input: TokenStream) -> TokenStream {
    plugin::plugin(input.into()).unwrap_or_else(syn::Error::into_compile_error).into()
}
