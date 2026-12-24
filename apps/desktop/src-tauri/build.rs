fn main() {
    let target = std::env::var("TARGET").expect("cargo sets TARGET for build scripts");
    println!("cargo:rustc-env=OMATELIER_TARGET_TRIPLE={target}");
    let attributes =
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "desktop_status",
            "open_logs",
            "quit_app",
            "reveal_path",
            "update_status",
            "check_for_updates",
            "download_update",
            "cancel_update_download",
            "install_update",
            "set_update_channel",
            "open_update_url",
        ]));
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}
