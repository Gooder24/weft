fn main() {
    // The page's commands (window.desktop); src/main.rs lets only the Weft server's origin in the main window call them.
    let manifest = tauri_build::AppManifest::new().commands(&["focus_main", "quit_app", "selftest_ping", "beeper_find", "beeper_media", "beeper_piece", "beeper_done", "board_call", "board_file", "board_put", "board_send", "collect", "cancel_collect", "call", "forget_calls", "follow", "moved_done"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest)).expect("tauri build");
}
