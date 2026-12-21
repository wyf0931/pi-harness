fn main() {
    let target = std::env::var("TARGET").expect("cargo sets TARGET for build scripts");
    println!("cargo:rustc-env=OMATELIER_TARGET_TRIPLE={target}");
    tauri_build::build()
}
