//! Whether a value fits a JSON Schema: types, fields, lists and choices.
use serde_json::Value;

/// What is wrong, for the model or person who made the value.
pub fn problems(v: &Value, schema: &Value) -> Vec<String> {
    let mut out = vec![];
    look(v, schema, "", &mut out);
    out
}
fn name(v: &Value) -> &'static str {
    match v {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(n) if n.is_i64() || n.is_u64() || n.as_f64().is_some_and(|f| f.fract() == 0.0) => "integer",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}
fn look(v: &Value, schema: &Value, at: &str, out: &mut Vec<String>) {
    let place = if at.is_empty() { "The value".to_string() } else { format!("`{}`", at.trim_start_matches('.')) };
    let kinds: Vec<&str> = match &schema["type"] {
        Value::String(s) => vec![s],
        Value::Array(all) => all.iter().filter_map(Value::as_str).collect(),
        _ => vec![],
    };
    let is = name(v);
    if !kinds.is_empty() && !kinds.iter().any(|k| *k == is || (*k == "number" && is == "integer")) {
        return out.push(format!("{place} must be {}, but is {is}.", kinds.join(" or ")));
    }
    if let Some(all) = schema["enum"].as_array()
        && !all.contains(v)
    {
        let all: Vec<_> = all.iter().map(Value::to_string).collect();
        return out.push(format!("{place} must be one of {}.", all.join(", ")));
    }
    if let Value::Object(o) = v {
        for f in schema["required"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            if !o.contains_key(f) {
                out.push(format!("`{}` is missing.", format!("{at}.{f}").trim_start_matches('.')));
            }
        }
        for (f, s) in schema["properties"].as_object().into_iter().flatten() {
            if let Some(v) = o.get(f) {
                look(v, s, &format!("{at}.{f}"), out);
            }
        }
    }
    if let (Value::Array(all), true) = (v, schema["items"].is_object()) {
        for (i, v) in all.iter().enumerate() {
            look(v, &schema["items"], &format!("{at}[{i}]"), out);
        }
    }
}
