use std::{env, fs, path::PathBuf};

fn main() {
    tauri_build::build();
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("android") {
        return;
    }
    // tauri-plugin-deep-link injects its mobile filters into every <activity>. Keeper owns
    // narrow routes in MainActivity and CaptureActivity instead. With `mobile: []`, only
    // empty marker pairs remain; removing them prevents a later broad injection from sending
    // keeper://capture to an activity that did not request MediaProjection consent.
    let manifest =
        PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("manifest directory")).join("gen/android/app/src/main/AndroidManifest.xml");
    println!("cargo:rerun-if-changed={}", manifest.display());
    let Ok(source) = fs::read_to_string(&manifest) else { return };
    const MARKER: &str = "<!-- DEEP LINK PLUGIN. AUTO-GENERATED. DO NOT REMOVE. -->";
    let mut output = source.clone();
    while let Some(start) = output.find(MARKER) {
        let after = start + MARKER.len();
        let Some(end) = output[after..].find(MARKER) else { break };
        output.replace_range(start..after + end + MARKER.len(), "");
    }
    let clean = output.lines().map(str::trim_end).collect::<Vec<_>>().join("\n") + "\n";
    if clean != source {
        fs::write(manifest, clean).expect("Keeper Android manifest");
    }
}
