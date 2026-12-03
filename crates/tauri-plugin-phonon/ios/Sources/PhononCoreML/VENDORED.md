# Vendored: phonon-coreml (Apache-2.0, Fermion Research)

Source: `phonon-coreml-src.tgz` from https://huggingface.co/FermionResearch/Phonon-2-CoreML at revision
`48af304c8db8bcc25307c206c199612f48479954` (SHA-256 of the tgz `633e97ca8d0c54b323ade42a3001feb507c4278c7cafe899d92ab30b9fde18ff`).
Files: `Sources/PhononCoreML/*.swift` (here) and `Binaries/PhononTDT.xcframework` (../PhononTDT.xcframework, the prebuilt greedy-TDT
decoder: ios-arm64, ios-arm64_x86_64-simulator, macos-arm64_x86_64).

One change: `@available(iOS 18.0, macOS 15.0, *)` on `public final class Transcriber` (MLModelConfiguration.functionName is iOS 18),
so the pod compiles in an app whose deployment target is below iOS 18. Everything else is byte-identical.
