import Foundation
import SwiftRs
import Tauri
import UIKit
import WebKit

private struct StartOptions: Decodable {
    let language: String?
    let dictionary: [String]?
}

/// Small adapter that lets the ported PhononEngine keep its callback-oriented API while
/// resolving/rejecting Tauri's native Invoke exactly once.
final class PhononPromise {
    private let onResolve: (Any?) -> Void
    private let onReject: (String, String) -> Void

    init(resolve: @escaping (Any?) -> Void, reject: @escaping (String, String) -> Void) {
        self.onResolve = resolve
        self.onReject = reject
    }

    func resolve(_ value: Any? = nil) { onResolve(value) }
    func reject(_ code: String, _ message: String) { onReject(code, message) }
}

@available(iOS 18.0, *)
@objc public class PhononPlugin: Plugin {
    private lazy var engine = PhononEngine { [weak self] name, data in
        self?.emit(name, data: data)
    }

    public override init() {
        super.init()
    }

    @objc public func status(_ invoke: Invoke) {
        invoke.resolve(Self.jsonObject(engine.modelStatus()))
    }

    @objc public func prepare(_ invoke: Invoke) {
        engine.prepare(modelDir: nil, options: [:], promise: promise(for: invoke))
    }

    @objc public func start(_ invoke: Invoke) {
        do {
            let args = try invoke.parseArgs(StartOptions.self)
            // The Core ML model is English-only. Dictionary hints are post-corrected in JS;
            // Android additionally passes them to its speech recognizer as biasing strings.
            let options: [String: Any] = [
                "language": args.language ?? "",
                "dictionary": args.dictionary ?? [],
            ]
            engine.startMic(options: options, promise: promise(for: invoke))
        } catch {
            invoke.reject(error.localizedDescription)
        }
    }

    @objc public func stop(_ invoke: Invoke) {
        engine.stop(options: [:], promise: promise(for: invoke))
    }

    @objc public func cancel(_ invoke: Invoke) {
        engine.cancel()
        invoke.resolve()
    }

    private func emit(_ event: String, data: [String: Any]) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let payload = JSTypes.coerceDictionaryToJSObject(data as NSDictionary) ?? [:]
            self.trigger(event, data: payload)
        }
    }

    private func promise(for invoke: Invoke) -> PhononPromise {
        PhononPromise(
            resolve: { value in
                guard let value else { invoke.resolve(); return }
                guard let object = value as? [String: Any] else {
                    invoke.reject("Phonon returned an invalid response.", code: "ERR_PHONON_RESPONSE")
                    return
                }
                invoke.resolve(Self.jsonObject(object))
            },
            reject: { code, message in invoke.reject(message, code: code) }
        )
    }

    private static func jsonObject(_ values: [String: Any]) -> JsonObject {
        values.reduce(into: JsonObject()) { result, entry in result[entry.key] = entry.value }
    }
}

@available(iOS 18.0, *)
@_cdecl("init_plugin_phonon")
public func initPlugin() -> Plugin {
    PhononPlugin()
}
