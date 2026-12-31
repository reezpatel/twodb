fn main() {
    let own = ["membrain_call_own", "membrain_stream_start", "membrain_stream_stop"];
    let commands: Vec<&str> = twodb_app::commands::COMMANDS.iter().copied().chain(own).collect();
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(Box::leak(commands.into_boxed_slice()))),
    )
    .expect("failed to run tauri-build");
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    #[test]
    fn every_shared_and_membrain_command_is_explicitly_allowed_on_main() {
        let own = ["membrain_call_own", "membrain_stream_start", "membrain_stream_stop"];
        let capability: serde_json::Value = serde_json::from_str(include_str!("capabilities/default.json")).unwrap();
        assert_eq!(capability["windows"], serde_json::json!(["main"]));
        assert_eq!(capability.get("remote"), None);
        let permissions: BTreeSet<_> = capability["permissions"].as_array().unwrap().iter().filter_map(|p| p.as_str()).collect();
        for command in twodb_app::commands::COMMANDS.iter().chain(&own) {
            let permission = format!("allow-{}", command.replace('_', "-"));
            assert!(permissions.contains(permission.as_str()), "{permission} is missing; {command} would be rejected by the Android ACL");
        }
        assert!(!permissions.contains("core:default"));
    }
}
