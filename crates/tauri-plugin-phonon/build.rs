const COMMANDS: &[&str] = &["status", "prepare", "start", "stop", "cancel"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .ios_path("ios")
        .try_build()
        .expect("failed to build the Phonon Tauri plugin");
}
