# Tauri plugin: Phonon dictation

On-device dictation for Omega Star's Tauri v2 mobile app. iOS uses the ported Phonon-2 Core ML live engine; Android uses `SpeechRecognizer` with `EXTRA_PREFER_OFFLINE` and streams partial results. Desktop returns `unsupported`; the JS component is mobile-gated.

## Wiring in Omega Star

The plugin crate is already a workspace member in the branch root `Cargo.toml`. The integration owner should add the path dependency to `app/src-tauri/Cargo.toml` (or its equivalent mobile dependency section):

```toml
[target.'cfg(any(target_os = "ios", target_os = "android"))'.dependencies]
tauri-plugin-phonon = { path = "../../crates/tauri-plugin-phonon" }
```

Then register it in the Tauri builder in `app/src-tauri/src/lib.rs` on mobile. Keep it with the existing builder setup; do not replace other plugins:

```rust
#[cfg(mobile)]
let builder = builder.plugin(tauri_plugin_phonon::init());
```

If the dependency and registration are deliberately unconditional, the desktop backend is a stub and each command returns `unsupported`.

Add the plugin permission to the mobile capability used by the app, for example `app/src-tauri/capabilities/mobile.json`:

```json
{
  "permissions": ["core:default", "phonon:default"]
}
```

Merge these entries into the app's existing capability rather than replacing it. `phonon:default` grants the plugin's `status`, `prepare`, `start`, `stop`, and `cancel` commands.

Add the microphone purpose string to the iOS app target's `Info.plist` (the generated Apple project may own this file):

```xml
<key>NSMicrophoneUsageDescription</key>
<string>Omega Star uses your microphone for on-device voice dictation.</string>
```

The Android plugin manifest declares `android.permission.RECORD_AUDIO`; Android merges it into the app. Verify the merged manifest includes it. The plugin requests runtime microphone permission when `start` is called. Do not request permission during `status` or `prepare`.

## Frontend usage

The reusable UI lives in `app/src/shell/dictation/` and is intentionally not wired into a particular composer by this branch. Add `DictateButton` to a mobile composer toolbar, document editor toolbar, or text field. It is hidden outside the Tauri mobile app.

Insert at an input or editor's current caret/selection:

```tsx
import { useRef } from "react";
import { DictateButton } from "@/shell/dictation/DictateButton";

const composerRef = useRef<HTMLTextAreaElement>(null);

<textarea ref={composerRef} value={draft} onChange={(event) => setDraft(event.target.value)} />
<DictateButton targetRef={composerRef} dictionary={["Exowatt", "ExoDyne"]} />
```

`targetRef` accepts an `input`, `textarea`, or `contenteditable` element. The component remembers the selection before the mic button takes focus, replaces the selected range at stop, and dispatches a bubbling `input` event. For a controlled editor, use its normal input/change handler to update application state.

For a caller-managed insertion path:

```tsx
<DictateButton onText={(transcript) => setDraft((current) => insertAtCursor(current, transcript))} />
```

When both `targetRef` and `onText` are supplied, the component inserts at the target's saved caret and also calls `onText` with the final transcript.

For a custom UI, `useDictation({ language, dictionary, userWords, hubs })` exposes `phase` (`idle`, `preparing`, `listening`, `processing`), `text`, normalized mic `level`, `error`, and `start` / `stop` / `cancel`. `userWords` accepts `{ text, heardAs }` entries and `hubs` accepts cached `HubVocabulary` entries when slash-command and device/model/folder correction is needed. `dictation.ts` wraps `plugin:phonon|status`, `prepare`, `start`, `stop`, `cancel`, and native events (`partial`, `final`, `level`, `error`). It returns `{ status: "unsupported", reason }` without invoking native code off mobile or when the plugin is not registered.

The correction layer ports phi-remote's conservative post-corrector, pronunciation matcher, built-in Exowatt/phi vocabulary, and SCOWL common-word guard. `dictionary?: string[]` supplies canonical words; iOS Phonon-2 itself is English-only, and sound-based correction is disabled for non-English language tags. The same terms are passed as Android recognition hints where the system API supports them.

## Model delivery, storage, and licensing

No model weights are checked into this repository. On iOS, `prepare` downloads the pinned `FermionResearch/Phonon-2-CoreML` revision `48af304c8db8bcc25307c206c199612f48479954` from Hugging Face at runtime. `ModelStore.swift` verifies each pinned file against its SHA-256, resumes partial HTTP Range downloads, and downloads about **345 MB** in total. By default it waits for connectivity and avoids expensive/constrained networks (cellular). It compiles the package to `Phonon-2.mlmodelc` in Application Support, excludes the folder from device backup, and removes the large `.mlpackage` after compilation. `status` reports readiness and byte counts.

Android uses the device's installed speech recognition service and asks it to prefer offline recognition. Actual offline availability depends on that service and its downloaded language pack; the plugin reports when no recognizer is installed. Android does not download the Core ML model.

The iOS target requires **iOS 18+** for the Phonon Core ML function API. The port vendors the Apache-2.0 PhononCoreML Swift sources and the small `PhononTDT.xcframework` decoder. Model weights are **CC-BY-4.0** and derived from NVIDIA Parakeet TDT; see [`MODEL-NOTICE`](MODEL-NOTICE), which must ship with the app. The copied common-word list carries its SCOWL notices in `app/src/shell/dictation/SCOWL-COPYRIGHT`.

The iOS audio session uses `.playAndRecord`, `.defaultToSpeaker`, and output-only `.allowBluetoothA2DP`. It intentionally does **not** enable Bluetooth HFP (`.allowBluetooth` / `.allowBluetoothHFP`), and it selects the built-in microphone when available and reselects it after route changes. Preserve this behavior: Bluetooth HFP previously routed dictation through a headset mic instead of the iPhone mic.

## Native API

| Command | Result |
| --- | --- |
| `status` | Engine support/readiness, model size, downloaded bytes, and iOS preparation state |
| `prepare` | Download/compile/load on iOS; validate recognizer availability on Android |
| `start({ language?, dictionary? })` | Starts capture and requests microphone permission on Android |
| `stop()` | Resolves to the final transcript string and emits `final { text }` |
| `cancel()` | Discards capture without committing a transcript |

While running, the plugin emits `partial { text }`, `level { rms }`, and `error { message, code? }`. The iOS `final` event also carries diagnostic fields; consumers should rely on `text`.
