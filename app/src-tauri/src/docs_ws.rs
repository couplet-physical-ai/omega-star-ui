//! Docs pages' live rooms: relays base64 y-websocket frames between an open page and
//! `{omegastar}/api/v1/docs/pages/{id}/live` with the sign-in's Bearer key (room_ws.rs), never in the window.

use std::sync::Arc;

use omega_core::connect::ConnectError;
use omega_data::OmegaData;
use tauri::{AppHandle, State};

use crate::Core;
use crate::room_ws;

const EVENT: &str = "docs_ws";

/// The open docs sockets by the window's id, apart from the canvas ones.
#[derive(Default)]
pub struct DocsSockets(Arc<room_ws::Sockets>);

impl DocsSockets {
    pub fn new() -> Arc<DocsSockets> {
        Arc::new(DocsSockets::default())
    }
}

fn bad(what: &str) -> ConnectError {
    ConnectError::new(0, "bad_request", what.to_string(), "Open the page from Docs.")
}

/// `wss://…/api/v1/docs/pages/{page}/live?ack=1` (stored-message counts, API.md §9); `page` is a UUID only.
pub fn ws_url(base: &str, page: &str) -> Result<String, ConnectError> {
    if !room_ws::is_uuid(page) {
        return Err(bad("that isn't a docs page id"));
    }
    room_ws::ws_url(base, &format!("/api/v1/docs/pages/{page}/live?ack=1"))
}

/// Connects; the window picked `socket` and already hears its `docs_ws` events (open, message, closed).
/// A refused upgrade closes with 4000 + the HTTP status (4401, 4403, 4404), a transport failure with 1006.
#[tauri::command]
pub async fn docs_ws_open(
    app: AppHandle,
    core: State<'_, Arc<Core>>,
    os: State<'_, Arc<OmegaData>>,
    sockets: State<'_, Arc<DocsSockets>>,
    socket: String,
    page: String,
) -> Result<(), ConnectError> {
    if !room_ws::valid_id(&socket) {
        return Err(bad("bad socket id"));
    }
    let url = ws_url(&os.server(), &page)?;
    let key = room_ws::signed_in_key(&core, "Sign in under Settings › Account, then open the page again.")?;
    room_ws::open(app, &sockets.0, EVENT, socket, url, key);
    Ok(())
}

/// Frames for the server, in order; false when that socket is gone or a frame isn't base64 of at most
/// [`room_ws::MAX_MESSAGE`] bytes.
#[tauri::command]
pub fn docs_ws_send(sockets: State<'_, Arc<DocsSockets>>, socket: String, frames: Vec<String>) -> bool {
    room_ws::send_frames(&sockets.0, &socket, &frames)
}

#[tauri::command]
pub fn docs_ws_close(sockets: State<'_, Arc<DocsSockets>>, socket: String) {
    room_ws::close(&sockets.0, &socket);
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;
    use tokio::sync::mpsc;

    const ID: &str = "0190a000-0000-7000-8000-00000000000a";

    #[test]
    fn urls_only_for_page_ids() {
        assert_eq!(
            ws_url("https://omegastar.exowatt.com/", ID).unwrap(),
            format!("wss://omegastar.exowatt.com/api/v1/docs/pages/{ID}/live?ack=1")
        );
        let upper = ID.to_uppercase();
        assert_eq!(
            ws_url("http://127.0.0.1:8080", &upper).unwrap(),
            format!("ws://127.0.0.1:8080/api/v1/docs/pages/{upper}/live?ack=1")
        );
        for bad in ["", "personal", "../x", &format!("{ID}/x"), &ID.replace('-', "x"), &ID[1..]] {
            assert!(ws_url("https://omegastar.exowatt.com", bad).is_err(), "{bad}");
        }
        assert!(ws_url("ftp://x", ID).is_err());
    }

    #[tokio::test]
    async fn relays_a_page_room_with_the_bearer_key_and_reports_the_close() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = ws_url(&format!("http://{}", listener.local_addr().unwrap()), ID).unwrap();
        let server = tokio::spawn(room_ws::testing::serve_once(listener));
        let ws = room_ws::connect_socket(&url, "os_secret").await.unwrap();
        let (tx, rx) = mpsc::unbounded_channel();
        tx.send(room_ws::Out::Frame(vec![0, 1, 2])).unwrap();
        let got = Arc::new(std::sync::Mutex::new(Vec::new()));
        let sink = got.clone();
        let end = room_ws::pump(ws, rx, move |kind, b64| sink.lock().unwrap().push((kind, b64))).await;
        assert_eq!(end, (4403, "revoked".to_string()));
        assert_eq!(*got.lock().unwrap(), vec![("message", Some("AAEC".to_string()))]);
        let (path, auth) = server.await.unwrap();
        assert_eq!(path, format!("/api/v1/docs/pages/{ID}/live?ack=1"));
        assert_eq!(auth.as_deref(), Some("Bearer os_secret"));
    }
}
