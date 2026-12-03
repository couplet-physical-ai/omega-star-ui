// Built-in microphone selection ported from phi-remote/modules/mic-route/ios/MicRouteModule.swift.
// Phonon dictation has no headset mode: iOS uses the phone mic even when Bluetooth audio is connected.
import AVFoundation

enum BuiltInMicRoute {
    /// Select the built-in mic when available; leave iOS's choice alone on devices without one.
    @discardableResult
    static func select(_ session: AVAudioSession = .sharedInstance()) -> Bool {
        guard let mic = session.availableInputs?.first(where: { $0.portType == .builtInMic }) else { return false }
        if session.currentRoute.inputs.first?.uid == mic.uid && session.preferredInput?.uid == mic.uid { return true }
        do {
            try session.setPreferredInput(mic)
            return true
        } catch {
            return false
        }
    }
}
