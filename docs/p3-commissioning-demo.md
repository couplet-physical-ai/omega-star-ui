# Interactive P3 commissioning in Omega Star

Open **Deployment & Commissioning → Commissioning demo** in the existing app. The page runs
in desktop and the hosted web build; it uses Omega Star's existing Exowatt sign-in. It is a
separate demonstration session, with simulated EMS responses and no equipment commands.

## Present with an iPad

1. On the presentation display, start a shared demo and choose **QR labels**. Print the labels,
   or put them on another screen. There are six planned P3 units, A1–A6.
2. Choose **Pair iPad**. Scan the pairing link with the iPad's system camera, open it in Safari,
   and sign in with the same Exowatt account as the display. Keep both devices on a network
   that can reach Omega Star. Sessions are private to their owner.
3. On the controller, choose **Scan P3 QR code** and allow camera access. The actual rear
   camera reads the printed label with native detection or jsQR. A photo of the label or a
   keyboard scanner can be used if camera access is unavailable.
4. The display follows registration. Use **Enroll in demo EMS**, **Confirm demo connection**,
   and **Complete commissioning** on the iPad to move the session through the next checks.
   Each action updates the registration and activity feed on both devices and selects its
   matching recorded Isaac scene. Repeated scans do not advance a registered unit.
5. Switch the display to **3D model** to orbit the CAD-derived P3. Video playback, replay and
   model inspection do not advance commissioning. Scan the next unit to continue the demo.

The browser camera needs HTTPS (or loopback during development). If access is refused, allow
Camera for this website in Safari's website settings. Camera tracks stop when the page hides,
the scanner closes, or the page unmounts; no camera frames are uploaded to the server.

## Shared state and integration

The backend dependency is the native `/api/v1/p3-demo/sessions` API. All endpoints require
verified person authentication and owner access. The web build sends its existing SSO cookie;
desktop and development use the existing authenticated data transport. No API key is embedded
in the web bundle or pairing URL. A pairing URL carries only a session UUID and controller role
in its query, which survives the existing SSO return path.

The client reads shared state every second while shown. Generation/revision ordering prevents
older responses replacing a recent write; one poll runs at a time. Each action carries a UUID
request ID, generation and expected unit stage. The server persists state and action receipts
atomically, preventing duplicate progression and stale actions after reset. Reconnection reads
the saved session; it does not manufacture successful steps locally.

Unconfirmed requests are saved in tab-local browser storage under their server, signed-in
person and session. Refreshing or signing in again preserves the exact request for safe replay
before another write. Other controller tabs keep their own pending requests; no credentials or
camera frames enter this recovery journal.

Real camera scans and screen synchronization are live. EMS records, acknowledgments, positions
and commissioning receipts remain demo data. The page never calls site EMS or PLC endpoints.
Existing live desktop commissioning remains a separate page.

## Media

The model and prerecorded clips are bundled under `/app/p3-demo/` behind the existing app
authentication. [Media provenance](p3-demo-media.md) records exact sources, hashes and model
limitations. No Isaac installation or live Kit stream is needed to run the presentation.

## Validation

Run the client typecheck, full tests, desktop and web builds, and client Rust workspace tests.
The pairing tests cover SSO-safe routing; scanner tests cover track cleanup and late permission
grants; shared-state tests cover poll serialization, stale responses, reset and error visibility.
Browser acceptance should use two separate contexts against an isolated native `_test` backend
and drive the actual QR decoder with a labeled virtual camera feed. A physical iPad camera
acceptance remains distinct from that automated check.

`client/scripts/record-p3-demo.py` reproduces that acceptance and records the native app with its
independent controller. It accepts only loopback URLs, checks the selected backend, and never
reads a key from the browser. With the isolated API on 8087 and authenticated Vite on 5293:

```sh
python client/scripts/record-p3-demo.py --base-url http://127.0.0.1:5293 \
  --backend-url http://127.0.0.1:8087 --isolated-test-data --out /tmp/omega-p3-demo-recording
```

The output includes the split-screen MP4, six-label PDF, screenshots and a JSON acceptance
receipt. Its camera input is emulated; the real capture and decoder path still runs. Saved
receipts describe that distinction and the source alignment used for the recording.
