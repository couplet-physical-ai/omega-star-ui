//! Canvas rooms (app/src/pages/canvas/socket.ts): relays base64 y-websocket frames between a board and
//! `{omegastar}/api/v1/canvases/{id}/ws` with the sign-in's Bearer key, so the key never reaches the window.

use std::sync::Arc;

use omega_core::connect::ConnectError;
use omega_data::OmegaData;
use tauri::{AppHandle, State};

use crate::Core;
use crate::room_ws;

const EVENT: &str = "canvas_ws";

/// The open canvas sockets by the window's id (room_ws.rs relays them).
#[derive(Default)]
pub struct CanvasSockets(Arc<room_ws::Sockets>);

impl CanvasSockets {
    pub fn new() -> Arc<CanvasSockets> {
        Arc::new(CanvasSockets::default())
    }
}

/// A canvas UUID or `personal`; nothing else reaches the URL.
pub fn valid_canvas(id: &str) -> bool {
    room_ws::is_uuid(id) || id == "personal"
}

fn bad(what: &str) -> ConnectError {
    ConnectError::new(0, "bad_request", what.to_string(), "Open the canvas from the Canvas page.")
}

/// `wss://…/api/v1/canvases/{id}/ws` for the server in use.
pub fn ws_url(base: &str, canvas: &str) -> Result<String, ConnectError> {
    if !valid_canvas(canvas) {
        return Err(bad("that isn't a canvas id"));
    }
    room_ws::ws_url(base, &format!("/api/v1/canvases/{canvas}/ws"))
}

/// Connects; the window picked `socket` and already hears its `canvas_ws` events (open, message, closed).
/// A refused upgrade closes with 4000 + the HTTP status (4401, 4403, 4404), a transport failure with 1006.
#[tauri::command]
pub async fn canvas_ws_open(
    app: AppHandle,
    core: State<'_, Arc<Core>>,
    os: State<'_, Arc<OmegaData>>,
    sockets: State<'_, Arc<CanvasSockets>>,
    socket: String,
    canvas: String,
) -> Result<(), ConnectError> {
    if !room_ws::valid_id(&socket) {
        return Err(bad("bad socket id"));
    }
    let url = ws_url(&os.server(), &canvas)?;
    let key = room_ws::signed_in_key(&core, "Sign in under Settings › Account, then open the canvas again.")?;
    room_ws::open(app, &sockets.0, EVENT, socket, url, key);
    Ok(())
}

/// Frames for the server, in order (the window batches what queued during the last call); false when
/// that socket is gone or a frame isn't base64 of at most [`room_ws::MAX_MESSAGE`] bytes.
#[tauri::command]
pub fn canvas_ws_send(sockets: State<'_, Arc<CanvasSockets>>, socket: String, frames: Vec<String>) -> bool {
    room_ws::send_frames(&sockets.0, &socket, &frames)
}

#[tauri::command]
pub fn canvas_ws_close(sockets: State<'_, Arc<CanvasSockets>>, socket: String) {
    room_ws::close(&sockets.0, &socket);
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::StreamExt as _;
    use room_ws::connect_socket;
    use tokio_tungstenite::tungstenite::Message;

    const ID: &str = "0190a000-0000-7000-8000-00000000000a";

    #[test]
    fn urls_only_for_canvas_ids() {
        assert_eq!(
            ws_url("https://omegastar.exowatt.com/", ID).unwrap(),
            format!("wss://omegastar.exowatt.com/api/v1/canvases/{ID}/ws")
        );
        assert_eq!(
            ws_url("http://127.0.0.1:8080", "personal").unwrap(),
            "ws://127.0.0.1:8080/api/v1/canvases/personal/ws"
        );
        for bad in ["", "../x", &format!("{ID}/ws"), "PERSONAL", &ID.replace('-', "x")] {
            assert!(ws_url("https://omegastar.exowatt.com", bad).is_err(), "{bad}");
        }
        assert!(ws_url("ftp://x", ID).is_err());
    }

    #[tokio::test]
    async fn a_canvas_room_relays_with_the_bearer_key() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = ws_url(&format!("http://{}", listener.local_addr().unwrap()), ID).unwrap();
        let server = tokio::spawn(room_ws::testing::serve_once(listener));
        let ws = connect_socket(&url, "os_secret").await.unwrap();
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        tx.send(room_ws::Out::Frame(vec![0, 0, 1, 0])).unwrap();
        assert_eq!(room_ws::pump(ws, rx, |_, _| {}).await, (4403, "revoked".to_string()));
        let (path, auth) = server.await.unwrap();
        assert_eq!(path, format!("/api/v1/canvases/{ID}/ws"));
        assert_eq!(auth.as_deref(), Some("Bearer os_secret"));
    }

    /// Against a running Omegastar: `OMEGASTAR_TEST_URL` and `OMEGASTAR_TEST_KEY_A` (see real.test.ts).
    #[tokio::test]
    #[ignore = "needs a running Omegastar"]
    async fn a_real_server_opens_with_sync_step_1() {
        let (Ok(base), Ok(key)) = (std::env::var("OMEGASTAR_TEST_URL"), std::env::var("OMEGASTAR_TEST_KEY_A")) else {
            return;
        };
        let mut ws = connect_socket(&ws_url(&base, "personal").unwrap(), &key).await.unwrap();
        let Some(Ok(Message::Binary(first))) = ws.next().await else { panic!("no first frame") };
        assert_eq!(&first[..2], &[0, 0], "sync step 1");
        let refused = connect_socket(&ws_url(&base, ID).unwrap(), &key).await.err().unwrap();
        assert_eq!(refused.0, 4404);
        let bad = connect_socket(&ws_url(&base, "personal").unwrap(), "os_nope").await.err().unwrap();
        assert_eq!(bad.0, 4401);
    }
}
