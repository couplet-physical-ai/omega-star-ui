import AuthenticationServices
import Tauri
import UIKit

struct AuthenticateArgs: Decodable {
  let url: String
  let callbackScheme: String
  /// A private session (no Safari cookies in or out): a stale Google or Omega Star cookie can't wedge it.
  let ephemeral: Bool?
}

struct OpenArgs: Decodable {
  let url: String
}

class AuthSessionPlugin: Plugin, ASWebAuthenticationPresentationContextProviding {
  private var activeSession: ASWebAuthenticationSession?

  @objc public func authenticate(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(AuthenticateArgs.self)
    guard let url = URL(string: args.url),
      let scheme = URLComponents(string: args.url)?.scheme,
      scheme == "https" || scheme == "http"
    else {
      invoke.reject("invalid authorization URL")
      return
    }

    DispatchQueue.main.async {
      if self.activeSession != nil {
        invoke.reject("authentication session already in progress")
        return
      }

      let session = ASWebAuthenticationSession(
        url: url,
        callbackURLScheme: args.callbackScheme
      ) { callbackURL, error in
        self.activeSession = nil
        if let error = error {
          if let authError = error as? ASWebAuthenticationSessionError,
            authError.code == .canceledLogin
          {
            invoke.reject("cancelled")
          } else {
            invoke.reject(error.localizedDescription)
          }
          return
        }
        guard let callbackURL = callbackURL,
          callbackURL.scheme?.caseInsensitiveCompare(args.callbackScheme) == .orderedSame
        else {
          invoke.reject("authentication session returned no callback")
          return
        }
        invoke.resolve(["callbackUrl": callbackURL.absoluteString])
      }
      session.prefersEphemeralWebBrowserSession = args.ephemeral ?? true
      session.presentationContextProvider = self
      self.activeSession = session
      if !session.start() {
        self.activeSession = nil
        invoke.reject("failed to start authentication session")
      }
    }
  }

  /// The system browser (Safari): the last-resort sign-in comes back through the app's URL scheme.
  @objc public func openExternal(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(OpenArgs.self)
    guard let url = URL(string: args.url), url.scheme == "https" || url.scheme == "http" else {
      invoke.reject("invalid URL")
      return
    }
    DispatchQueue.main.async {
      UIApplication.shared.open(url, options: [:]) { opened in
        if opened { invoke.resolve() } else { invoke.reject("Safari didn't open") }
      }
    }
  }

  @objc public func cancel(_ invoke: Invoke) {
    DispatchQueue.main.async {
      self.activeSession?.cancel()
      self.activeSession = nil
      invoke.resolve()
    }
  }

  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    let keyWindow = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
      .first { $0.isKeyWindow }
    return keyWindow ?? UIWindow(frame: .zero)
  }
}

@_cdecl("init_plugin_auth_session")
public func initPlugin() -> Plugin {
  AuthSessionPlugin()
}
