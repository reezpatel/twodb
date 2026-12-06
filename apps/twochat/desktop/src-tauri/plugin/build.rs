fn main() {
    tauri_plugin::Builder::new(&[
        "login", "logout", "restore_session", "http_request", "start_call",
        "answer_call", "end_call", "set_muted", "set_camera_enabled",
    ])
        .android_path("android")
        .build();
}

