use crate::{contract, manifest::Manifest};
use proc_macro2::TokenStream;
use quote::{format_ident, quote};
use std::path::PathBuf;
use syn::{Error, Ident, LitStr, Result, Token, parse::{Parse, ParseStream}};

struct Input {
    name: Ident,
    inline: bool,
    text: LitStr,
}

impl Parse for Input {
    fn parse(p: ParseStream) -> Result<Self> {
        let name = p.parse()?;
        p.parse::<Token![,]>()?;
        let inline = p.peek(Ident);
        if inline {
            let word: Ident = p.parse()?;
            if word != "inline" {
                return Err(Error::new(word.span(), "expected a path, or inline = \"..\""));
            }
            p.parse::<Token![=]>()?;
        }
        let text = p.parse()?;
        p.parse::<Option<Token![,]>>()?;
        Ok(Input { name, inline, text })
    }
}

pub fn plugin(input: TokenStream) -> Result<TokenStream> {
    let Input { name, inline, text } = syn::parse2(input)?;
    let err = |e: String| Error::new(text.span(), e);
    let (content, rebuild) = if inline {
        (text.value(), quote!())
    } else {
        let path = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default()).join(text.value());
        let content = std::fs::read_to_string(&path).map_err(|e| err(format!("{}: {e}", path.display())))?;
        let path = path.to_string_lossy().into_owned();
        // Makes cargo build again when the file changes.
        (content, quote!(const _: &str = include_str!(#path);))
    };
    let m = Manifest::read(&content).map_err(|e| err(format!("plugin manifest: {e}")))?;
    let (id, version) = (&m.id, m.version.to_string());
    let spaces = contract::spaces_kind(&m.scope.spaces).ok_or_else(|| err("plugin manifest: spaces must be \"none\", \"single\" or \"multi\"".into()))?;
    let required = m.required().map_err(err)?;
    let (ids, versions): (Vec<_>, Vec<_>) = required.into_iter().unzip();
    let (may_ids, may_versions): (Vec<_>, Vec<_>) = m.optional().map_err(err)?.into_iter().unzip();
    let api = |id: &str| Ident::new(&format!("{}_api", id.replace('-', "_")), text.span());
    let (own, others) = (api(id), ids.iter().chain(&may_ids).map(|id| api(id)));
    let capabilities = m.capabilities.iter().map(|c| format_ident!("{}", contract::camel(c)));
    let names = &m.capabilities;
    let hosts = m.hosts.iter().map(|h| format_ident!("{h:?}"));
    Ok(quote! {
        #rebuild
        #[derive(Debug)]
        pub struct #name;
        impl ::twodb_sdk::PluginInfo for #name {
            type Contract = #own::Contract;
            const MANIFEST: ::twodb_sdk::Manifest = ::twodb_sdk::Manifest {
                id: #id,
                version: #version,
                requires: &[#((#ids, #versions)),*],
                optional: &[#((#may_ids, #may_versions)),*],
                capabilities: &[#(#names),*],
                spaces: ::twodb_sdk::Spaces::#spaces,
            };
        }
        impl ::twodb_sdk::Requires<#own::Contract> for #name {}
        // With only one `Requires`, the compiler assumes that one is meant and gives a confusing error.
        impl ::twodb_sdk::Requires<()> for #name {}
        impl ::twodb_sdk::Requires<::twodb_sdk::kernel::Contract> for #name {}
        #(impl ::twodb_sdk::Requires<#others::Contract> for #name {})*
        #(impl ::twodb_sdk::Has<::twodb_sdk::capability::#capabilities> for #name {})*
        #(impl ::twodb_sdk::RunsOn<::twodb_sdk::host::#hosts> for #name {})*
        const _: () = assert!(
            ::twodb_sdk::same_text(#id, <#own::Contract as ::twodb_sdk::ContractInfo>::ID),
            "the id in the manifest and the id in contract! are different"
        );
    })
}
