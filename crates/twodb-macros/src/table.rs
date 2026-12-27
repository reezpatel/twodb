use crate::contract::snake;
use proc_macro2::TokenStream;
use quote::{format_ident, quote};
use syn::{
    Error, Expr, ExprLit, Fields, Ident, ItemStruct, Lit, LitStr, Result, Token, parse::Parser, punctuated::Punctuated, spanned::Spanned,
};

pub fn table(settings: TokenStream, item: TokenStream) -> Result<TokenStream> {
    let mut item: ItemStruct = syn::parse2(item)?;
    let (mut sync, mut spaces, mut visible, mut owner, mut window) = (false, false, None, None, None);
    let mut indexes: Vec<LitStr> = vec![];
    for s in Punctuated::<Expr, Token![,]>::parse_terminated.parse2(settings)? {
        match &s {
            Expr::Path(p) if p.path.is_ident("sync") => sync = true,
            Expr::Path(p) if p.path.is_ident("spaces") => spaces = true,
            Expr::Assign(a) => match (&*a.left, &*a.right) {
                (Expr::Path(p), Expr::Lit(ExprLit { lit: Lit::Str(v), .. })) if p.path.is_ident("visible") => visible = Some(v.clone()),
                (Expr::Path(p), Expr::Lit(ExprLit { lit: Lit::Str(v), .. })) if p.path.is_ident("owner") => owner = Some(v.clone()),
                (Expr::Path(p), Expr::Lit(ExprLit { lit: Lit::Str(v), .. })) if p.path.is_ident("window") => window = Some(v.clone()),
                (Expr::Path(p), Expr::Lit(ExprLit { lit: Lit::Str(v), .. })) if p.path.is_ident("index") => indexes.push(v.clone()),
                _ => return Err(Error::new(s.span(), KNOWN)),
            },
            _ => return Err(Error::new(s.span(), KNOWN)),
        }
    }
    let visible = visible.ok_or_else(|| {
        Error::new(
            item.ident.span(),
            "say who can see the rows: #[table(visible = \"workspace\")]; also possible: owner, members(..), parent(..), server",
        )
    })?;
    let Fields::Named(fields) = &mut item.fields else {
        return Err(Error::new(item.ident.span(), "a table needs fields with names"));
    };
    let has_ids = fields.named.iter().any(|f| f.attrs.iter().any(|a| a.path().is_ident("id")));
    let (mut names, mut types, mut infos, mut keys, mut checks) = (vec![], vec![], vec![], vec![], vec![]);
    let mut consts = vec![];
    let mut storage_infos = vec![];
    for f in &mut fields.named {
        let (name, ty) = (f.ident.clone().expect("named"), f.ty.clone());
        let (mut id, mut index, mut merge) = (name == "id", false, format_ident!("Last"));
        let storage = f.attrs.iter().any(|a| a.path().is_ident("storage"));
        for a in &f.attrs {
            if a.path().is_ident("id") {
                id = true;
            } else if a.path().is_ident("index") {
                index = true;
            } else if a.path().is_ident("merge") {
                let kind: Ident = a.parse_args()?;
                merge = match &*kind.to_string() {
                    _ if !sync => return Err(Error::new(kind.span(), "only a table with `sync` is merged")),
                    "max" => format_ident!("Max"),
                    "sum" => format_ident!("Sum"),
                    _ => return Err(Error::new(kind.span(), "use max or sum; without it the last edit wins")),
                };
            }
        }
        f.attrs.retain(|a| !["id", "index", "merge", "storage"].iter().any(|n| a.path().is_ident(n)));
        if storage && (!sync || id || merge != "Last") {
            return Err(Error::new(name.span(), "#[storage] is only for a retired, non-id, last-write-wins column of a sync table"));
        }
        let text = name.to_string();
        let constant = Ident::new(&text.to_uppercase(), name.span());
        if merge != "Last" {
            checks.push(quote!(let _: ::twodb_contract::Column<Row, i64> = Row::#constant;));
        }
        if id && !storage {
            keys.push((name.clone(), ty.clone()));
        }
        let vis = &f.vis;
        if !storage {
            consts.push(quote!(#vis const #constant: ::twodb_contract::Column<Self, #ty> = ::twodb_contract::Column::new(#text);));
        }
        let info = quote!(::twodb_contract::ColumnInfo {
            name: #text,
            kind: <#ty as ::twodb_contract::ColumnValue>::KIND,
            nullable: <#ty as ::twodb_contract::ColumnValue>::NULLABLE,
            id: #id,
            merge: ::twodb_contract::Merge::#merge,
            index: #index,
            file: <#ty as ::twodb_contract::ColumnValue>::FILE,
        });
        if storage {
            storage_infos.push(info);
        } else {
            infos.push(info);
        }
        if !storage {
            names.push(name);
            types.push(ty);
        }
    }
    if keys.is_empty() || keys.len() > 3 {
        let hint = if has_ids { "at most 3 columns can be #[id]" } else { "a table needs a column `id`, or 2 to 3 columns marked #[id]" };
        return Err(Error::new(item.ident.span(), hint));
    }
    let column = |text: &str, at: &LitStr| match names.iter().find(|n| *n == text) {
        Some(n) => Ok(Ident::new(&n.to_string().to_uppercase(), at.span())),
        None => Err(Error::new(at.span(), format!("there is no column {text:?}"))),
    };
    let owner_info = match &owner {
        Some(o) => {
            let c = column(&o.value(), o)?;
            checks.push(quote!(let _: ::twodb_contract::Column<Row, ::twodb_contract::UserId> = Row::#c;));
            quote!(Some(#o))
        }
        None => quote!(None),
    };
    let window_info = match &window {
        Some(w) => {
            let text = w.value();
            let parts = text.split_once(',').and_then(|(c, d)| {
                Some((c.trim().to_string(), d.trim().strip_suffix("days")?.trim().parse::<u32>().ok().filter(|d| (1..=36500).contains(d))?))
            });
            let (name, days) = parts.ok_or_else(|| {
                Error::new(w.span(), "write the column with the time and how long apps keep a row: window = \"created_at, 90 days\"")
            })?;
            if !sync || visible.value().trim_start().starts_with("parent") {
                return Err(Error::new(w.span(), "only a table with `sync` and without a parent can have a window"));
            }
            let c = column(&name, w)?;
            checks.push(quote!(let _: ::twodb_contract::Column<Row, i64> = Row::#c;));
            quote!(Some((#name, #days)))
        }
        None => quote!(None),
    };
    let mut index_infos: Vec<Vec<String>> = vec![];
    for i in &indexes {
        let text = i.value();
        let of: Vec<_> = text.split(',').map(|c| c.trim().to_string()).collect();
        for c in &of {
            column(c, i)?;
        }
        if of.len() < 2 {
            return Err(Error::new(i.span(), "for a single column, write #[index] above it"));
        }
        if (1..of.len()).any(|n| of[..n].contains(&of[n])) || index_infos.contains(&of) {
            return Err(Error::new(i.span(), "this is listed twice"));
        }
        index_infos.push(of);
    }
    let info_of = |other: &Ident| {
        if sync { quote!(::twodb_contract::synced::<#other>()) } else { quote!(<#other as ::twodb_contract::Row>::info) }
    };
    let bad = || Error::new(visible.span(), "use workspace, owner, members(MemberRow, column), parent(ParentRow, column) or server");
    let rule = match visible.parse::<Expr>().map_err(|_| bad())? {
        Expr::Path(p) if p.path.is_ident("workspace") => quote!(Workspace),
        Expr::Path(p) if p.path.is_ident("server") && !sync => quote!(Server),
        Expr::Path(p) if p.path.is_ident("server") => {
            return Err(Error::new(visible.span(), "a synced table cannot be for the server only"));
        }
        Expr::Path(p) if p.path.is_ident("owner") => {
            if owner.is_none() {
                return Err(Error::new(visible.span(), "say which column has the user: owner = \"user_id\""));
            }
            quote!(Owner)
        }
        Expr::Call(call) => {
            let part = |i: usize| match call.args.get(i) {
                Some(Expr::Path(p)) => p.path.get_ident().map(|n| Ident::new(&n.to_string(), visible.span())),
                _ => None,
            };
            let (Expr::Path(kind), Some(other), Some(theirs), 2) = (&*call.func, part(0), part(1), call.args.len()) else {
                return Err(bad());
            };
            let info = info_of(&other);
            let text = theirs.to_string();
            if kind.path.is_ident("members") {
                // The table of the things themselves has their id in `id`.
                let own = if names.contains(&theirs) { text.clone() } else { "id".into() };
                let (a, b) = (Ident::new(&text.to_uppercase(), visible.span()), column(&own, &visible)?);
                checks.push(quote!(::twodb_contract::same_type(#other::#a, Row::#b);));
                quote!(Members { members: #info, theirs: #text, own: #own })
            } else if kind.path.is_ident("parent") {
                if spaces {
                    return Err(Error::new(visible.span(), "leave out `spaces`: rows are in the spaces of their parent"));
                }
                let c = column(&text, &visible)?;
                checks.push(quote!(::twodb_contract::same_type(#other::ID, Row::#c);));
                quote!(Parent { parent: #info, own: #text })
            } else {
                return Err(bad());
            }
        }
        _ => return Err(bad()),
    };
    if spaces && keys.len() != 1 {
        return Err(Error::new(item.ident.span(), "a table with `spaces` needs a single column `id`"));
    }
    let ident = &item.ident;
    if let Fields::Named(fields) = &mut item.fields {
        fields.named =
            std::mem::take(&mut fields.named).into_iter().filter(|f| f.ident.as_ref().is_some_and(|name| names.contains(name))).collect();
    }
    let name = snake(ident.to_string().strip_suffix("Row").unwrap_or(&ident.to_string()));
    let (key_names, key_types): (Vec<_>, Vec<_>) = keys.into_iter().unzip();
    let (key_type, key) = match &key_types[..] {
        [one] => (quote!(#one), quote!(#(self.#key_names.clone())*)),
        _ => (quote!((#(#key_types),*)), quote!((#(self.#key_names.clone()),*))),
    };
    let marker = if sync {
        quote!(impl ::twodb_contract::Synced for #ident {} const _: () = ::twodb_contract::listed_table::<#ident>();)
    } else {
        quote!(impl ::twodb_contract::ServerOnly for #ident {})
    };
    let count = names.len();
    Ok(quote! {
        #[derive(Debug, Clone, PartialEq, ::twodb_contract::serde::Serialize, ::twodb_contract::serde::Deserialize, ::twodb_contract::schemars::JsonSchema)]
        #[serde(crate = "::twodb_contract::serde")]
        #[schemars(crate = "::twodb_contract::schemars")]
        #item
        #[allow(dead_code)]
        impl #ident { #(#consts)* }
        impl ::twodb_contract::Row for #ident {
            type Contract = Contract;
            type Key = #key_type;
            fn info() -> ::twodb_contract::TableInfo {
                const COLUMNS: &[::twodb_contract::ColumnInfo] = &[#(#infos),*];
                ::twodb_contract::TableInfo {
                    plugin: <Contract as ::twodb_contract::ContractInfo>::ID,
                    name: #name,
                    columns: COLUMNS,
                    visible: ::twodb_contract::Visible::#rule,
                    owner: #owner_info,
                    spaces: #spaces,
                    sync: #sync,
                    window: #window_info,
                    indexes: &[#(&[#(#index_infos),*]),*],
                    storage: &[#(#storage_infos),*],
                    schema: |g| g.subschema_for::<Self>(),
                }
            }
            fn key(&self) -> Self::Key { #key }
            fn values(&self) -> Vec<::twodb_contract::Value> {
                vec![#(::twodb_contract::ColumnValue::to_value(&self.#names)),*]
            }
            fn from_values(values: Vec<::twodb_contract::Value>) -> ::twodb_contract::Result<Self> {
                let [#(#names),*]: [::twodb_contract::Value; #count] =
                    values.try_into().map_err(|_| ::twodb_contract::Error::internal("wrong number of columns"))?;
                Ok(Self { #(#names: ::twodb_contract::ColumnValue::from_value(#names)?),* })
            }
        }
        const _: () = { #[allow(dead_code)] type Row = #ident; #(#checks)* };
        #marker
    })
}

const KNOWN: &str = "unknown setting; known are: sync, spaces, visible = \"..\", owner = \"..\", window = \"..\", index = \"..\"; retired fields use #[storage]";
