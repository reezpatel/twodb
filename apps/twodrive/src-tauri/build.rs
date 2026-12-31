fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "twodrive_read",
            "twodrive_save",
            "twodrive_upload_start",
            "twodrive_upload_chunk",
            "twodrive_upload_finish",
            "twodrive_upload_cancel",
        ]),
    ))
    .expect("failed to run tauri-build");
}
