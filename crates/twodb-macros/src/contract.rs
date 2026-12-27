use proc_macro2::TokenStream;
use quote::{format_ident, quote};
use syn::{Attribute, Error, Expr, ExprLit, Fields, Item, ItemEnum, ItemStruct, Lit, LitStr, Meta, Result, Token, parse::Parser, punctuated::Punctuated, spanned::Spanned};

pub fn method(settings: TokenStream, item: TokenStream) -> Result<TokenStream> {
    let item: ItemStruct = syn::parse2(item)?;
    let settings = Punctuated::<Expr, Token![,]>::parse_terminated.parse2(settings)?;
    let mut settings = settings.into_iter();
    let Some(name) = settings.next().as_ref().and_then(name_of) else {
        return Err(Error::new(item.ident.span(), "the method needs a name: #[method(\"example.create\")]"));
    };
    check_name(&name)?;
    let (mut public, mut allow_system, mut interactive, mut stream) = (false, false, false, false);
    let (mut only, mut spaces, mut tool) = (None, quote!(None), quote!(Changes));
    for s in settings {
        match &s {
            Expr::Path(p) if p.path.is_ident("public") => public = true,
            Expr::Path(p) if p.path.is_ident("allow_system") => allow_system = true,
            Expr::Path(p) if p.path.is_ident("stream") => stream = true,
            Expr::Path(p) if p.path.is_ident("interactive_only") => interactive = true,
            Expr::Assign(a) if matches!(&*a.left, Expr::Path(p) if p.path.is_ident("only")) => {
                let who = match &*a.right {
                    Expr::Lit(ExprLit { lit: Lit::Str(s), .. }) if s.value() == "super_admin" => quote!(SuperAdmin),
                    Expr::Lit(ExprLit { lit: Lit::Str(s), .. }) if s.value() == "workspace_owner" => quote!(WorkspaceOwner),
                    _ => return Err(Error::new(a.right.span(), "use \"super_admin\" or \"workspace_owner\"")),
                };
                only = Some(quote!(::twodb_contract::Only::#who));
            }
            Expr::Assign(a) if matches!(&*a.left, Expr::Path(p) if p.path.is_ident("spaces")) => {
                let kind = match &*a.right {
                    Expr::Lit(ExprLit { lit: Lit::Str(s), .. }) => spaces_kind(&s.value()),
                    _ => None,
                };
                let kind = kind.ok_or_else(|| Error::new(a.right.span(), "use \"none\", \"single\" or \"multi\""))?;
                spaces = quote!(Some(::twodb_contract::Spaces::#kind));
            }
            Expr::Assign(a) if matches!(&*a.left, Expr::Path(p) if p.path.is_ident("tool")) => {
                tool = match &*a.right {
                    Expr::Lit(ExprLit { lit: Lit::Str(s), .. }) if s.value() == "read" => quote!(Reads),
                    Expr::Lit(ExprLit { lit: Lit::Bool(b), .. }) if !b.value => quote!(Closed),
                    _ => return Err(Error::new(a.right.span(), "use \"read\" if it changes nothing, or false if no AI may call it")),
                };
            }
            _ => return Err(Error::new(s.span(), "unknown setting; known are: public, allow_system, stream, interactive_only, only = \"..\", spaces = \"..\", tool = \"read\" or false")),
        }
    }
    if allow_system && (interactive || only.is_some()) {
        return Err(Error::new(name.span(), "`allow_system` is for calls without a person, so it does not go with `only` or `interactive_only`"));
    }
    let (kind, returns, piece) = if stream { (quote!(StreamMethod), quote!(Streams), quote!(Item)) } else { (quote!(Method), quote!(Returns), quote!(Output)) };
    let only = only.map_or(quote!(None), |o| quote!(Some(#o)));
    let ident = &item.ident;
    Ok(quote! {
        #[derive(Debug, Clone, ::twodb_contract::serde::Serialize, ::twodb_contract::serde::Deserialize, ::twodb_contract::schemars::JsonSchema)]
        #[serde(crate = "::twodb_contract::serde")]
        #[schemars(crate = "::twodb_contract::schemars")]
        #item
        impl ::twodb_contract::#kind for #ident {}
        impl ::twodb_contract::Request for #ident {
            type Contract = Contract;
            const NAME: &'static str = #name;
            const PUBLIC: bool = #public;
            const ALLOW_SYSTEM: bool = #allow_system;
            const INTERACTIVE: bool = #interactive;
            const STREAM: bool = #stream;
            const ONLY: Option<::twodb_contract::Only> = #only;
            const SPACES: Option<::twodb_contract::Spaces> = #spaces;
            const TOOL: ::twodb_contract::ToolUse = ::twodb_contract::ToolUse::#tool;
            fn schemas(input: &mut ::twodb_contract::schemars::SchemaGenerator, output: &mut ::twodb_contract::schemars::SchemaGenerator) -> ::twodb_contract::MethodSchemas {
                ::twodb_contract::MethodSchemas {
                    request: input.subschema_for::<Self>(),
                    reply: output.subschema_for::<<Self as ::twodb_contract::#returns>::#piece>(),
                    errors: <<Self as ::twodb_contract::#returns>::Error as ::twodb_contract::ContractError>::describe(output),
                }
            }
        }
        const _: () = {
            ::twodb_contract::check_name(#name, <Contract as ::twodb_contract::ContractInfo>::ID);
            ::twodb_contract::listed::<#ident>();
        };
    })
}

pub fn job(settings: TokenStream, item: TokenStream) -> Result<TokenStream> {
    let item: ItemStruct = syn::parse2(item)?;
    let mut settings = Punctuated::<Expr, Token![,]>::parse_terminated.parse2(settings)?.into_iter();
    let Some(name) = settings.next().as_ref().and_then(name_of) else {
        return Err(Error::new(item.ident.span(), "the job needs a name: #[job(\"example.index\")]"));
    };
    check_name(&name)?;
    let (mut retry, mut minutes, mut agent) = (5u32, 10u32, false);
    for s in settings {
        if matches!(&s, Expr::Path(p) if p.path.is_ident("agent")) {
            agent = true;
            continue;
        }
        let known = match &s {
            Expr::Assign(a) => match (&*a.left, &*a.right) {
                (Expr::Path(p), Expr::Lit(ExprLit { lit: Lit::Int(n), .. })) if p.path.is_ident("retry") => Some((&mut retry, n)),
                (Expr::Path(p), Expr::Lit(ExprLit { lit: Lit::Int(n), .. })) if p.path.is_ident("minutes") => Some((&mut minutes, n)),
                _ => None,
            },
            _ => None,
        };
        let (setting, n) = known.ok_or_else(|| Error::new(s.span(), "unknown setting; known are: retry = 5, minutes = 10, agent"))?;
        *setting = n.base10_parse()?;
    }
    if minutes == 0 {
        return Err(Error::new(name.span(), "a job needs at least 1 minute"));
    }
    let ident = &item.ident;
    let checks = sent(&name, ident, quote!(listed_job));
    Ok(quote! {
        #[derive(Debug, Clone, ::twodb_contract::serde::Serialize, ::twodb_contract::serde::Deserialize)]
        #[serde(crate = "::twodb_contract::serde")]
        #item
        impl ::twodb_contract::Job for #ident {
            type Contract = Contract;
            const NAME: &'static str = #name;
            const RETRY: u32 = #retry;
            const MINUTES: u32 = #minutes;
            const AGENT: bool = #agent;
        }
        #checks
    })
}

pub fn event(name: TokenStream, item: TokenStream) -> Result<TokenStream> {
    let item: ItemStruct = syn::parse2(item)?;
    let name: LitStr = syn::parse2(name).map_err(|e| Error::new(e.span(), "the event needs a name and nothing else: #[event(\"example.created\")]"))?;
    check_name(&name)?;
    let ident = &item.ident;
    let checks = sent(&name, ident, quote!(listed_event));
    Ok(quote! {
        #[derive(Debug, Clone, ::twodb_contract::serde::Serialize, ::twodb_contract::serde::Deserialize)]
        #[serde(crate = "::twodb_contract::serde")]
        #item
        impl ::twodb_contract::Event for #ident {
            type Contract = Contract;
            const NAME: &'static str = #name;
        }
        #checks
    })
}

fn sent(name: &LitStr, ident: &syn::Ident, listed: TokenStream) -> TokenStream {
    quote! {
        const _: () = {
            ::twodb_contract::check_name(#name, <Contract as ::twodb_contract::ContractInfo>::ID);
            ::twodb_contract::#listed::<#ident>();
        };
    }
}

pub fn spaces_kind(s: &str) -> Option<syn::Ident> {
    ["none", "single", "multi"].contains(&s).then(|| format_ident!("{}", camel(s)))
}

/// `kv.encrypted` -> `KvEncrypted`
pub fn camel(s: &str) -> String {
    let word = |w: &str| w[..1].to_uppercase() + &w[1..];
    s.split(['.', '_', '-']).filter(|w| !w.is_empty()).map(word).collect()
}

/// `"example.create"`, or `concat!("example", ".create")` for macros that write a contract, e.g. that of a chat.
fn name_of(e: &Expr) -> Option<LitStr> {
    match e {
        Expr::Lit(ExprLit { lit: Lit::Str(s), .. }) => Some(s.clone()),
        Expr::Group(g) => name_of(&g.expr),
        Expr::Macro(m) if m.mac.path.is_ident("concat") => {
            let parts = m.mac.parse_body_with(Punctuated::<Expr, Token![,]>::parse_terminated).ok()?;
            let parts: Option<Vec<_>> = parts.iter().map(name_of).collect();
            let parts = parts.filter(|p| !p.is_empty())?;
            Some(LitStr::new(&parts.iter().map(LitStr::value).collect::<String>(), parts[0].span()))
        }
        _ => None,
    }
}

fn check_name(name: &LitStr) -> Result<()> {
    let value = name.value();
    let good = |part: &str| !part.is_empty() && part.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-');
    if value.contains('.') && value.split('.').all(good) {
        return Ok(());
    }
    Err(Error::new(name.span(), "use small letters and a dot after the plugin's id, e.g. \"example.create\""))
}

pub fn data(settings: TokenStream, item: TokenStream) -> Result<TokenStream> {
    no_settings(settings)?;
    let item: Item = syn::parse2(item)?;
    if !matches!(item, Item::Struct(_) | Item::Enum(_)) {
        return Err(Error::new(item.span(), "#[data] is for structs and enums"));
    }
    Ok(quote! {
        #[derive(Debug, Clone, PartialEq, ::twodb_contract::serde::Serialize, ::twodb_contract::serde::Deserialize, ::twodb_contract::schemars::JsonSchema)]
        #[serde(crate = "::twodb_contract::serde")]
        #[schemars(crate = "::twodb_contract::schemars")]
        #item
    })
}

fn no_settings(settings: TokenStream) -> Result<()> {
    if settings.is_empty() { Ok(()) } else { Err(Error::new(settings.span(), "this has no settings")) }
}

pub fn error(settings: TokenStream, item: TokenStream) -> Result<TokenStream> {
    no_settings(settings)?;
    let mut item: ItemEnum = syn::parse2(item)?;
    let ident = item.ident.clone();
    let (mut messages, mut errors, mut infos) = (vec![], vec![], vec![]);
    for v in &item.variants {
        let name = &v.ident;
        if name == "Other" {
            return Err(Error::new(name.span(), "`Other` is added automatically"));
        }
        let message = comment(&v.attrs).ok_or_else(|| Error::new(name.span(), "add a comment (///); callers see it as the message"))?;
        let code = snake(&name.to_string());
        let (fields, data) = match &v.fields {
            Fields::Unit => (quote!(), quote!(None)),
            Fields::Named(f) => {
                let names: Vec<_> = f.named.iter().map(|f| &f.ident).collect();
                let keys = names.iter().map(|n| n.as_ref().expect("named").to_string());
                (quote!({ #(#names),* }), quote!(Some(::twodb_contract::serde_json::json!({ #(#keys: #names),* }))))
            }
            Fields::Unnamed(f) => return Err(Error::new(f.span(), "give the fields names; callers get them as data")),
        };
        let (keys, types): (Vec<_>, Vec<_>) = v.fields.iter().filter_map(|f| Some((f.ident.as_ref()?.to_string(), &f.ty))).unzip();
        infos.push(quote!(::twodb_contract::ErrorInfo {
            code: format!("{}.{}", <Contract as ::twodb_contract::ContractInfo>::ID, #code),
            message: #message,
            data: vec![#((#keys, g.subschema_for::<#types>())),*],
        }));
        messages.push(quote!(Self::#name { .. } => #message));
        errors.push(quote!(Self::#name #fields => {
            let code = format!("{}.{}", <Contract as ::twodb_contract::ContractInfo>::ID, #code);
            ::twodb_contract::Error { data: #data, ..::twodb_contract::Error::new(code, #message) }
        }));
    }
    item.variants.push(syn::parse_quote! {
        /// Everything else, such as an error of another plugin.
        Other(::twodb_contract::Error)
    });
    Ok(quote! {
        #[derive(Debug, Clone, PartialEq)]
        #item
        impl ::twodb_contract::ContractError for #ident {
            fn into_error(self) -> ::twodb_contract::Error {
                match self { #(#errors,)* Self::Other(e) => e }
            }
            fn describe(g: &mut ::twodb_contract::schemars::SchemaGenerator) -> Vec<::twodb_contract::ErrorInfo> {
                let _ = &g;
                vec![#(#infos),*]
            }
        }
        impl ::std::fmt::Display for #ident {
            fn fmt(&self, f: &mut ::std::fmt::Formatter) -> ::std::fmt::Result {
                f.write_str(match self { #(#messages,)* Self::Other(e) => return e.fmt(f) })
            }
        }
        impl ::std::error::Error for #ident {}
        impl From<::twodb_contract::Error> for #ident {
            fn from(e: ::twodb_contract::Error) -> Self { Self::Other(e) }
        }
        impl<E: ::twodb_contract::ContractError> From<::twodb_contract::CallError<E>> for #ident {
            fn from(e: ::twodb_contract::CallError<E>) -> Self { Self::Other(e.into()) }
        }
    })
}

fn comment(attrs: &[Attribute]) -> Option<String> {
    let lines = attrs.iter().filter_map(|a| match &a.meta {
        Meta::NameValue(m) if m.path.is_ident("doc") => match &m.value {
            Expr::Lit(ExprLit { lit: Lit::Str(s), .. }) => Some(s.value().trim().to_string()),
            _ => None,
        },
        _ => None,
    });
    let text = lines.collect::<Vec<_>>().join(" ").trim().to_string();
    (!text.is_empty()).then_some(text)
}

/// `TitleEmpty` -> `title_empty`
pub fn snake(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars() {
        if c.is_uppercase() && !out.is_empty() {
            out.push('_');
        }
        out.extend(c.to_lowercase());
    }
    out
}
