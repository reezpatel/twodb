//! Writes the types of the contracts for TypeScript, one file per plugin.
use crate::api;
use schemars::{SchemaGenerator, generate::SchemaSettings};
use serde_json::{Map, Value, json};
use std::{collections::BTreeMap, fmt::Write, fs, io, path::Path};
use twodb_contract::{ContractInfo, Only};
use twodb_kernel::ContractDescription;

const START: &str = "// Written by `twodb types`. Do not edit.\n";

/// The server's own methods, and those of the plugins.
pub fn write(folder: &Path, plugins: &[ContractDescription]) -> io::Result<()> {
    fs::create_dir_all(folder)?;
    fs::write(folder.join("client.ts"), include_str!("client.ts"))?;
    for (name, text) in files(plugins) {
        fs::write(folder.join(name), text)?;
    }
    Ok(())
}

/// A contract whose plugin is not part of this program, e.g. `of::<engage_api::Contract>()`.
pub fn of<C: ContractInfo>() -> ContractDescription {
    ContractDescription { id: C::ID, methods: C::METHODS, tables: C::TABLES }
}

/// The name and text of each file.
pub fn files(plugins: &[ContractDescription]) -> Vec<(String, String)> {
    [of::<api::Contract>()].iter().chain(plugins).map(|c| (format!("{}.ts", c.id), one(c))).collect()
}

fn one(c: &ContractDescription) -> String {
    let settings = SchemaSettings::draft2020_12();
    let (mut input, mut output) = (SchemaGenerator::new(settings.clone().for_deserialize()), SchemaGenerator::new(settings.for_serialize()));
    let methods: Vec<_> = c.methods.iter().filter(|m| m.public).map(|m| (m, (m.schemas)(&mut input, &mut output))).collect();
    let tables: Vec<_> = c.tables.iter().map(|t| t()).map(|t| (t, (t.schema)(&mut output))).collect();

    // A type can look different on the way in, e.g. because a field with a default may be left out.
    let (ins, outs) = (input.take_definitions(false), output.take_definitions(false));
    let differs = |name: &str| outs.get(name).is_some_and(|o| Some(o) != ins.get(name));
    let mut changed: Vec<&String> = ins.keys().filter(|n| differs(n)).collect();
    // Also those that contain a type that differs.
    loop {
        let more: Vec<_> = ins.iter().filter(|(n, s)| outs.contains_key(*n) && !changed.contains(n) && refs(s).iter().any(|r| changed.iter().any(|c| c == r))).map(|x| x.0).collect();
        if more.is_empty() {
            break;
        }
        changed.extend(more);
    }
    let of_input = |name: &str| if changed.iter().any(|c| *c == name) { format!("{name}Input") } else { name.into() };
    let mut types: BTreeMap<String, String> = outs.iter().map(|(n, s)| (n.clone(), declare(n, s, &|n| n.into()))).collect();
    for (name, schema) in &ins {
        let name = of_input(name);
        types.insert(name.clone(), declare(&name, schema, &of_input));
    }

    let mut calls = String::new();
    for (m, s) in &methods {
        // The comment of the request is that of the method.
        let request = s.request.as_value();
        let about = request["$ref"].as_str().and_then(|r| ins.get(last(r))).and_then(|d| d["description"].as_str()).unwrap_or_default();
        let who = match (m.only, m.interactive) {
            (Some(Only::SuperAdmin), _) => "Only for super admins, with a session.",
            (Some(Only::WorkspaceOwner), _) => "Only for the owner of the workspace.",
            (None, true) => "Not with an API key.",
            _ => "",
        };
        calls += &comment(&[about, who].join(" "), "  ");
        let errors: Vec<_> = s
            .errors
            .iter()
            .map(|e| {
                let data = e.data.iter().map(|(n, s)| format!("{}: {}", key(n), ts(s.as_value(), &|n| n.into(), "    ")));
                let data = data.collect::<Vec<_>>().join("; ");
                if data.is_empty() { format!("{{ code: {} }}", json!(e.code)) } else { format!("{{ code: {}; data: {{ {data} }} }}", json!(e.code)) }
            })
            .collect();
        let errors = if errors.is_empty() { "never".into() } else { errors.join(" | ") };
        let result = if m.stream { "piece" } else { "result" };
        // `struct Me;` is null, which looks odd in a call; the server takes `{}` as well.
        let target = request["$ref"].as_str().and_then(|r| ins.get(last(r))).unwrap_or(request);
        let params = if target["type"] == "null" { "Record<string, never>".into() } else { ts(request, &of_input, "  ") };
        let _ = writeln!(calls, "  {}: {{ params: {params}; {result}: {}; error: {errors} }};", json!(m.name), ts(s.reply.as_value(), &|n| n.into(), "  "));
    }
    let mut text = format!("{START}import type {{ Id }} from \"./client.ts\";\n\n/** Can be called from outside. */\nexport interface Methods {{\n{calls}}}\n");
    if !tables.is_empty() {
        text += "\n/** Available offline. */\nexport interface Tables {\n";
        for (t, s) in &tables {
            let _ = writeln!(text, "  {}: {};", json!(format!("{}.{}", t.plugin, t.name)), ts(s.as_value(), &|n| n.into(), "  "));
        }
        text += "}\n";
    }
    for t in types.values() {
        text = text + "\n" + t;
    }
    if !text.contains("Id<") {
        text = text.replace("import type { Id } from \"./client.ts\";\n\n", "");
    }
    text
}

fn last(reference: &str) -> &str {
    reference.rsplit('/').next().unwrap_or(reference)
}
/// The names of all types in it.
fn refs(v: &Value) -> Vec<&str> {
    match v {
        Value::Object(o) => o.iter().flat_map(|(k, v)| if k == "$ref" { v.as_str().map(last).into_iter().collect() } else { refs(v) }).collect(),
        Value::Array(a) => a.iter().flat_map(refs).collect(),
        _ => vec![],
    }
}
fn comment(text: &str, indent: &str) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ").replace("*/", "* /");
    if text.is_empty() { text } else { format!("{indent}/** {text} */\n") }
}
fn key(name: &str) -> String {
    let plain = name.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_') && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    if plain { name.into() } else { json!(name).to_string() }
}
fn declare(name: &str, schema: &Value, names: &dyn Fn(&str) -> String) -> String {
    format!("{}export type {name} = {};\n", comment(schema["description"].as_str().unwrap_or_default(), ""), ts(schema, names, ""))
}

/// The type for a schema. `names` says what a type it refers to is called.
fn ts(s: &Value, names: &dyn Fn(&str) -> String, indent: &str) -> String {
    let Value::Object(o) = s else { return "unknown".into() };
    let all = |v: &Value, with: &str| {
        let parts: Vec<_> = v.as_array().into_iter().flatten().map(|s| ts(s, names, indent)).collect();
        // `A | null` twice is confusing.
        let mut seen = vec![];
        parts.into_iter().for_each(|p| if !seen.contains(&p) { seen.push(p) });
        if seen.len() > 1 { format!("({})", seen.join(with)) } else { seen.join(with) }
    };
    if let Some(r) = o.get("$ref").and_then(Value::as_str) {
        // A variant with a type of its own: the tag stands beside it.
        let more = o.get("properties").map(|_| object(o, names, indent));
        return more.map_or(names(last(r)), |m| format!("({m} & {})", names(last(r))));
    }
    if let Some(id) = o.get("x-id").and_then(Value::as_str) {
        let null = matches!(o.get("type"), Some(Value::Array(k)) if k.contains(&json!("null")));
        return format!("Id<{}>{}", json!(id), if null { " | null" } else { "" });
    }
    if let Some(c) = o.get("const") {
        return c.to_string();
    }
    if let Some(Value::Array(e)) = o.get("enum") {
        return e.iter().map(Value::to_string).collect::<Vec<_>>().join(" | ");
    }
    for (name, with) in [("oneOf", " | "), ("anyOf", " | "), ("allOf", " & ")] {
        if let Some(v) = o.get(name) {
            let more = o.get("properties").map(|_| object(o, names, indent));
            return more.map_or(all(v, with), |m| format!("{m} & {}", all(v, with)));
        }
    }
    let kind = |k: &str| match k {
        "string" => "string".into(),
        "integer" | "number" => "number".into(),
        "boolean" => "boolean".into(),
        "null" => "null".into(),
        "array" => match (o.get("prefixItems"), o.get("items")) {
            (Some(Value::Array(p)), _) => format!("[{}]", p.iter().map(|s| ts(s, names, indent)).collect::<Vec<_>>().join(", ")),
            (_, items) => {
                let one = items.map_or("unknown".into(), |i| ts(i, names, indent));
                if one.contains(' ') && !one.starts_with(['{', '(']) { format!("({one})[]") } else { format!("{one}[]") }
            }
        },
        "object" => object(o, names, indent),
        _ => "unknown".into(),
    };
    match o.get("type") {
        Some(Value::String(k)) => kind(k),
        Some(Value::Array(k)) => k.iter().filter_map(Value::as_str).map(kind).collect::<Vec<_>>().join(" | "),
        _ => "unknown".into(),
    }
}
fn object(o: &Map<String, Value>, names: &dyn Fn(&str) -> String, indent: &str) -> String {
    let inner = format!("{indent}  ");
    let mut text = String::new();
    let required: Vec<_> = o.get("required").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect();
    // By name: whether serde_json keeps the order depends on which crates are built together.
    let fields: BTreeMap<_, _> = o.get("properties").and_then(Value::as_object).into_iter().flatten().collect();
    for (name, s) in fields {
        text += &comment(s["description"].as_str().unwrap_or_default(), &inner);
        let _ = writeln!(text, "{inner}{}{}: {};", key(name), if required.contains(&&**name) { "" } else { "?" }, ts(s, names, &inner));
    }
    match o.get("additionalProperties") {
        Some(s @ Value::Object(_)) if text.is_empty() => format!("Record<string, {}>", ts(s, names, indent)),
        _ if text.is_empty() => "Record<string, never>".into(),
        _ => format!("{{\n{text}{indent}}}"),
    }
}

