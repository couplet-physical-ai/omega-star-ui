fn main() {
    let result = tauri_plugin::Builder::new(&["authenticate"])
        .android_path("android")
        .ios_path("ios")
        .try_build();

    if !(std::env::var_os("DOCS_RS").is_some()
        && std::env::var("TARGET")
            .unwrap_or_default()
            .contains("android"))
    {
        result.unwrap();
    }
}
