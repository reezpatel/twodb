//! An AI finds public methods by their descriptions, so each that it may call needs one.
use schemars::{SchemaGenerator, generate::SchemaSettings};
use twodb_contract::ToolUse;
use twodb_kernel::Kernel;

#[test]
fn methods_for_an_ai_are_described() {
    let mut missing = vec![];
    for c in twodb_server::plugins(Kernel::server()).contracts() {
        for m in c.methods.iter().filter(|m| m.public && !m.stream && !m.interactive && m.only.is_none() && m.tool != ToolUse::Closed) {
            let settings = SchemaSettings::draft2020_12();
            let (mut input, mut output) = (SchemaGenerator::new(settings.clone().for_deserialize()), SchemaGenerator::new(settings.for_serialize()));
            let request = (m.schemas)(&mut input, &mut output).request;
            let types = input.take_definitions(false);
            // The comment above the struct is with the type that the request points to.
            let named = request.as_value()["$ref"].as_str().and_then(|r| types.get(r.rsplit('/').next()?));
            let about = named.unwrap_or(request.as_value())["description"].as_str().unwrap_or_default();
            if about.trim().is_empty() {
                missing.push(m.name);
            }
        }
    }
    assert!(missing.is_empty(), "write a comment (///) above the request of these methods, or close them with `tool = false`:\n{}", missing.join("\n"));
}
