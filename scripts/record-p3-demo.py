"""Smoke-test and record the native Omega Star P3 demo on isolated loopback data.

Uses real getUserMedia and QR decoding with a generated camera input, not optics.
Requires Python Playwright, Pillow, Node app dependencies, ffmpeg, and Chromium.
"""
import argparse
import base64
import io
import json
from pathlib import Path
import subprocess
import tempfile
from urllib.parse import parse_qs, urlencode, urlsplit, urlunsplit
import uuid

from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageStat
from playwright.sync_api import expect, sync_playwright


SERIAL = "P3-DEMO-0001"
QR = f"exowatt://p3-v0-5-1-20261016-{SERIAL}"
API = "/os-api/p3-demo/sessions"
STAGE_LABELS = {"planned": "Ready to scan", "registered": "Registered", "enrolled": "EMS linked", "online": "Online", "commissioned": "Commissioned"}
REMEMBER = "localStorage.setItem('omega-star.os-web.v1', '1')"
CAMERA_PROOF = """(() => {
  delete globalThis.BarcodeDetector;
  const proof = window.__p3CameraProof = { calls: 0, streams: [] };
  const actual = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    proof.calls++;
    const stream = await actual(constraints);
    proof.streams.push(stream);
    return stream;
  };
})()"""


def loopback_url(value):
    parsed = urlsplit(value)
    if parsed.scheme != "http" or parsed.hostname not in ("127.0.0.1", "localhost", "::1"):
        raise argparse.ArgumentTypeError("Only an isolated http loopback test server is allowed.")
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise argparse.ArgumentTypeError("The test server URL cannot contain credentials, query, or fragment.")
    return value.rstrip("/")


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", type=loopback_url, default="http://127.0.0.1:5293")
    parser.add_argument("--backend-url", type=loopback_url, default="http://127.0.0.1:8087")
    parser.add_argument("--app", type=Path, default=Path(__file__).resolve().parents[1] / "app")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--labels-out", type=Path, help="Optional destination for the six-label PDF exported from the native UI.")
    parser.add_argument("--isolated-test-data", action="store_true", required=True,
                        help="Confirm these existing servers use a separate _test database and generated test person.")
    return parser.parse_args()


def camera_fixture(app, scratch):
    code = "import qrcode from 'qrcode-generator'; const qr=qrcode(0,'M'); qr.addData(process.argv[1]); qr.make(); process.stdout.write(qr.createDataURL(10,40));"
    data = subprocess.check_output(["node", "--input-type=module", "-e", code, QR], cwd=app, text=True)
    picture = Image.open(io.BytesIO(base64.b64decode(data.split(",", 1)[1]))).convert("RGB")
    picture = picture.resize((360, 360), Image.Resampling.NEAREST)
    label, video = scratch / "qr.png", scratch / "camera.y4m"
    picture.save(label)
    subprocess.run([
        "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=white:s=640x480:r=15:d=8",
        "-loop", "1", "-i", str(label), "-filter_complex", "[0:v][1:v]overlay=140:60:enable='gte(t,2)',format=yuv420p",
        "-t", "8", "-f", "yuv4mpegpipe", str(video),
    ], check=True)
    return video


def stage(page, value):
    expect(page.locator(".p3d-record .p3d-stage-badge")).to_have_text(STAGE_LABELS[value], timeout=25_000)


def main_scroll(page, top=0):
    page.locator(".p3d").evaluate("(node, top) => node.scrollTop = top", top)


def save(page, path):
    page.screenshot(path=str(path), animations="disabled")


def matching_frame(video, reference, box):
    x, y, width, height = [round(box[key]) for key in ("x", "y", "width", "height")]
    target = Image.open(reference).convert("RGB").crop((x, y, x + width, y + height)).resize((96, 160), Image.Resampling.BILINEAR)
    pixels = subprocess.check_output([
        "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-i", str(video), "-vf",
        f"crop={width}:{height}:{x}:{y},fps=4,scale=96:160:flags=bilinear", "-pix_fmt", "rgb24", "-f", "rawvideo", "-",
    ])
    size = 96 * 160 * 3
    scores = []
    for index in range(len(pixels) // size):
        frame = Image.frombytes("RGB", (96, 160), pixels[index * size:(index + 1) * size])
        score = sum(ImageStat.Stat(ImageChops.difference(frame, target)).mean) / 3
        scores.append((score, index / 4))
    best = min(score for score, _ in scores)
    assert best < 12, "The captured recording must match the native UI reference."
    return min(at for score, at in scores if score < best + .6)


def banner_picture(path):
    picture = Image.new("RGB", (2000, 70), "#101415")
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 24)
    ImageDraw.Draw(picture).text((1000, 35), "Omega Star  •  camera input emulated  •  EMS simulated  •  Isaac prerecorded", font=font, fill="white", anchor="mm")
    picture.save(path)


class Recording:
    def __init__(self, args, browser):
        self.args = args
        self.out = args.out.resolve()
        self.browser = browser
        self.errors = []
        self.requests = []
        self.contexts = []
        self.proof = {
            "scope": "native Omega Star app; loopback servers; generated verified test person; isolated _test database",
            "camera": "Chromium emulated video input through real getUserMedia and QR decoder; no physical iPad optics tested",
            "decoder": "Actual jsQR fallback; native BarcodeDetector disabled for reproducible cross-browser coverage",
            "ems": "isolated simulated commissioning session; no EMS or hardware calls",
            "isaac": "prerecorded source CAD simulation clips",
            "steps": [],
        }

    def context(self, width, height, name, touch=False, record=False):
        options = {"viewport": {"width": width, "height": height}, "device_scale_factor": 1, "timezone_id": "UTC", "has_touch": touch, "permissions": ["camera"]}
        if record:
            options.update(record_video_dir=str(self.out / "raw" / name), record_video_size={"width": width, "height": height})
        context = self.browser.new_context(**options)
        context.add_init_script(REMEMBER)
        context.add_init_script(CAMERA_PROOF)
        self.contexts.append(context)
        return context

    def page(self, context):
        page = context.new_page()
        page.set_default_timeout(25_000)
        page.on("pageerror", lambda error: self.errors.append(str(error)))
        page.on("request", self.capture_request)
        return page

    def capture_request(self, request):
        if request.method != "POST" or "/p3-demo/sessions/" not in request.url:
            return
        if not request.url.endswith("/actions"):
            return
        self.requests.append(request.post_data_json)

    def api(self, page, path="", method="GET", body=None):
        url = self.args.base_url + API + path
        response = page.request.fetch(url, method=method, data=body)
        return response, response.json()

    def read(self):
        response, value = self.api(self.display, "/" + self.session_id)
        assert response.status == 200
        assert response.headers.get("cache-control") == "no-store"
        return value["session"]

    def startup(self):
        self.display_context = self.context(1440, 1080, "display", record=True)
        self.tablet_context = self.context(1024, 1366, "tablet", touch=True, record=True)
        self.display = self.page(self.display_context)
        self.tablet = self.page(self.tablet_context)
        info = self.display.request.get(self.args.base_url + "/os-api/__dev").json()
        assert loopback_url(info["serverUrl"]) == self.args.backend_url, "Vite must point to the explicitly selected isolated test backend."
        assert info["hasKey"], "Configure a generated verified test-person key server-side; the script never reads one."
        self.display.goto(self.args.base_url + "/?p3demo=new", wait_until="domcontentloaded")
        expect(self.display.get_by_role("button", name="Start a shared demo", exact=True)).to_be_enabled(timeout=90_000)
        expect(self.display.get_by_role("button", name="Reset view", exact=True)).to_be_visible(timeout=90_000)
        save(self.display, self.out / "01-native-landing.png")
        print("Landing screenshot ready: " + str(self.out / "01-native-landing.png"), flush=True)
        self.display.get_by_role("button", name="Start a shared demo", exact=True).click()
        stage(self.display, "planned")
        self.session_id = parse_qs(urlsplit(self.display.url).query)["p3demo"][0]
        self.proof["session_id"] = self.session_id
        self.controller_url = self.url("controller")
        self.tablet.goto(self.controller_url, wait_until="domcontentloaded")
        stage(self.tablet, "planned")
        expect(self.tablet.get_by_role("button", name="Scan P3 QR code")).to_be_enabled()
        self.verify_clip("crane.mp4")
        main_scroll(self.display)
        main_scroll(self.tablet)
        self.display_record_box = self.display.locator(".p3d-record").bounding_box()
        self.tablet_record_box = self.tablet.locator(".p3d-record").bounding_box()
        save(self.display, self.out / "02-native-display-ready.png")
        save(self.tablet, self.out / "03-ipad-ready.png")
        print("Independent display and iPad ready", flush=True)

    def url(self, view):
        parts = urlsplit(self.args.base_url)
        return urlunsplit((parts.scheme, parts.netloc, parts.path + "/", urlencode({"p3demo": self.session_id, "view": view}), ""))

    def verify_clip(self, suffix):
        self.display.wait_for_function("suffix => { const v=document.querySelector('.p3d-player video'); return v && v.readyState>=2 && v.videoWidth===1920 && v.currentSrc.endsWith(suffix); }", arg=suffix, timeout=30_000)

    def camera_scan(self):
        self.display.wait_for_timeout(1800)
        self.tablet.get_by_role("button", name="Scan P3 QR code").click()
        expect(self.tablet.get_by_label("Live device camera", exact=True)).to_be_visible()
        save(self.tablet, self.out / "04-real-camera-input-emulated.png")
        stage(self.tablet, "registered")
        stage(self.display, "registered")
        self.verify_clip("hero.mp4")
        self.first_scan = next(request for request in self.requests if request["type"] == "scan")
        proof = self.tablet.evaluate("() => ({ calls: window.__p3CameraProof.calls, tracks: window.__p3CameraProof.streams.flatMap(stream => stream.getVideoTracks().map(track => ({ kind: track.kind, state: track.readyState, settings: {width: track.getSettings().width, height: track.getSettings().height} }))) })")
        assert proof["calls"] >= 1 and proof["tracks"], "getUserMedia must really run."
        assert all(track["state"] == "ended" for track in proof["tracks"]), "Camera tracks must stop after capture."
        self.proof["camera_evidence"] = proof
        current = self.read()
        assert current["units"][0]["stage"] == "registered"
        self.proof["steps"].append({"stage": "registered", "revision": current["revision"], "camera_decoded": True, "independent_display_readback": True})
        print("Real camera path decoded generated QR; both screens registered", flush=True)
        main_scroll(self.tablet)
        save(self.display, self.out / "05-registration-shared.png")
        save(self.tablet, self.out / "06-ipad-registered.png")
        self.display.wait_for_timeout(2200)

    def advance(self):
        steps = [("enrolled", "Enroll in demo EMS", "connect.mp4"), ("online", "Confirm demo connection", "hero.mp4"), ("commissioned", "Complete commissioning", "field.mp4")]
        for value, button, clip in steps:
            self.tablet.get_by_role("button", name=button, exact=True).click()
            stage(self.tablet, value)
            stage(self.display, value)
            self.verify_clip(clip)
            current = self.read()
            assert current["units"][0]["stage"] == value
            self.proof["steps"].append({"stage": value, "revision": current["revision"], "independent_display_readback": True})
            print("Shared stage: " + value, flush=True)
            main_scroll(self.tablet)
            self.display.wait_for_timeout(2800)
        assert all(item["status"] == "pass" for item in current["units"][0]["checklist"])
        assert current["units"][0]["commissioningId"] == "DEMO-COMMISSION-A1"
        save(self.display, self.out / "07-native-commissioned.png")
        save(self.tablet, self.out / "08-ipad-commissioned.png")

    def model_and_pair(self):
        self.display.get_by_role("button", name="3D model", exact=True).click()
        expect(self.display.get_by_role("button", name="Reset view", exact=True)).to_be_visible(timeout=90_000)
        canvas = self.display.locator(".p3-model__viewport canvas")
        box = canvas.bounding_box()
        assert box and box["width"] > 100
        self.display.mouse.move(box["x"] + box["width"] * .48, box["y"] + box["height"] * .5)
        self.display.mouse.down()
        self.display.mouse.move(box["x"] + box["width"] * .66, box["y"] + box["height"] * .48, steps=10)
        self.display.mouse.up()
        self.display.wait_for_timeout(1200)
        save(self.display, self.out / "09-native-cad-model.png")
        self.display.get_by_role("button", name="Reset view", exact=True).click()
        self.proof["model"] = {"real_glb_loaded": True, "orbit_and_reset": True}
        self.display.get_by_role("button", name="Scene", exact=True).click()
        self.verify_clip("field.mp4")
        self.display.get_by_role("button", name="Pair iPad", exact=True).first.click()
        expect(self.display.get_by_role("dialog", name="Pair your iPad")).to_be_visible()
        link = self.display.locator(".p3d-link-label input").input_value()
        assert link == self.controller_url
        self.pair_box = self.display.get_by_role("dialog", name="Pair your iPad").bounding_box()
        save(self.display, self.out / "10-pair-ipad.png")
        self.display.wait_for_timeout(2200)
        self.display.get_by_role("button", name="Close dialog", exact=True).click()
        self.display.wait_for_timeout(1500)

    def same_browser(self):
        self.display.get_by_role("button", name="Pair iPad", exact=True).first.click()
        with self.display.expect_popup() as popup:
            self.display.get_by_role("link", name="Open controller", exact=True).click()
        controller = popup.value
        stage(controller, "commissioned")
        expect(controller.locator(".p3d-controller")).to_be_visible()
        assert self.display.locator(".p3d-controller").count() == 0
        with controller.expect_popup() as popup:
            controller.get_by_role("link", name="Display", exact=True).click()
        second_display = popup.value
        stage(second_display, "commissioned")
        assert second_display.locator(".p3d-controller").count() == 0
        expect(controller.locator(".p3d-controller")).to_be_visible()
        assert self.display.locator(".p3d-controller").count() == 0
        second_display.close()
        controller.close()
        self.display.get_by_role("button", name="Close dialog", exact=True).click()
        self.proof["same_browser"] = {"open_controller_preserves_display": True, "open_display_preserves_controller": True}

    def labels_pdf(self):
        self.display.get_by_role("button", name="QR labels", exact=True).click()
        expect(self.display.get_by_role("dialog", name="P3 QR labels", exact=True)).to_be_visible()
        expect(self.display.locator(".p3d-print-label")).to_have_count(6)
        labels = self.display.locator(".p3d-print-label small").all_text_contents()
        assert labels == [f"exowatt://p3-v0-5-1-20261016-P3-DEMO-{i:04}" for i in range(1, 7)]
        target = (self.args.labels_out or self.out / "p3-demo-labels.pdf").resolve()
        target.parent.mkdir(parents=True, exist_ok=True)
        self.display.pdf(path=str(target), format="A4", print_background=True, margin={"top": "0", "bottom": "0", "left": "0", "right": "0"})
        self.display.get_by_role("button", name="Close dialog", exact=True).click()
        self.proof["labels_pdf"] = {"path": str(target), "known_demo_labels": 6, "exported_from_native_ui": True}

    def invalid_and_repeat(self):
        before = self.read()
        self.tablet.locator(".p3d-manual summary").click()
        self.tablet.get_by_label("P3 QR contents", exact=True).fill("exowatt://p3-v0-5-1-20261016-P3-REAL-0001")
        self.tablet.get_by_role("button", name="Register QR", exact=True).click()
        expect(self.tablet.get_by_role("alert")).to_contain_text("not one of this demo", timeout=20_000)
        assert self.read()["revision"] == before["revision"]
        save(self.tablet, self.out / "11-unknown-qr-feedback.png")
        self.tablet.get_by_label("P3 QR contents", exact=True).fill(QR)
        self.tablet.get_by_role("button", name="Register QR", exact=True).click()
        expect(self.tablet.get_by_role("status").filter(has_text="QR accepted")).to_be_visible()
        stage(self.tablet, "commissioned")
        after = self.read()
        assert after["units"][0]["stage"] == "commissioned"
        assert len(after["events"]) == len(before["events"]) + 1
        assert after["events"][-1]["type"] == "selected"
        self.proof["negative"] = {"unknown_qr_no_mutation": True, "repeat_scan_no_advance_and_selects_event": True}

    def reset_fence(self):
        self.tablet.get_by_role("button", name="Reset demo", exact=True).click()
        self.tablet.get_by_role("button", name="Confirm reset", exact=True).click()
        stage(self.tablet, "planned")
        stage(self.display, "planned")
        current = self.read()
        assert current["generation"] == 1
        path = "/" + self.session_id + "/actions"
        replay = self.display.request.post(self.args.base_url + API + path, data=self.first_scan, headers={"Idempotency-Key": self.first_scan["requestId"]})
        assert replay.status == 200
        assert replay.headers.get("cache-control") == "no-store"
        replayed = replay.json()["session"]
        assert replayed["generation"] == 1 and replayed["units"][0]["stage"] == "planned", "Action replay must return current reset state."
        stale = {"type": "scan", "qr": QR, "generation": 0, "requestId": str(uuid.uuid4())}
        response, value = self.api(self.display, path, "POST", stale)
        assert response.status == 409 and value["error"]["code"] == "stale_generation"
        assert self.read()["revision"] == current["revision"]
        self.proof["negative"].update({"reset_fences_stale_generation": True, "old_request_replay_returns_current_state": True})

    def responsive_and_auth(self):
        phone_context = self.context(390, 844, "phone", touch=True)
        phone = self.page(phone_context)
        phone.goto(self.controller_url, wait_until="domcontentloaded")
        stage(phone, "planned")
        for name, page in [("display", self.display), ("tablet", self.tablet), ("phone", phone)]:
            sizes = page.evaluate("() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, demo: document.querySelector('.p3d').clientWidth, content: document.querySelector('.p3d').scrollWidth })")
            assert sizes["document"] <= sizes["viewport"] + 1, f"{name} document overflow: {sizes}"
            assert sizes["content"] <= sizes["demo"] + 1, f"{name} demo overflow: {sizes}"
            self.proof.setdefault("responsive", {})[name] = sizes
        save(phone, self.out / "12-phone-controller.png")
        anonymous = phone.request.get(self.args.backend_url + "/api/v1/p3-demo/sessions/" + self.session_id)
        assert anonymous.status == 401, "A session ID alone must not authorize access."
        missing, _ = self.api(phone, "/" + str(uuid.uuid4()))
        assert missing.status == 404
        self.proof["auth"] = {"session_id_without_auth_refused": True, "unknown_session_refused": True, "independent_browser_contexts": 3}
        phone.close()

    def close(self):
        display_video, tablet_video = self.display.video, self.tablet.video
        for context in self.contexts:
            context.close()
        self.display_video, self.tablet_video = display_video.path(), tablet_video.path()
        self.proof["browser_errors"] = self.errors
        assert not self.errors, self.errors

    def failure(self, error):
        for name in ["display", "tablet"]:
            page = getattr(self, name, None)
            if page and not page.is_closed():
                save(page, self.out / f"failure-{name}.png")
        self.proof["failure"] = str(error)
        self.proof["browser_errors"] = self.errors
        (self.out / "failed-acceptance.json").write_text(json.dumps(self.proof, indent=2) + "\n")

    def compose(self, scratch):
        registered = matching_frame(self.display_video, self.out / "05-registration-shared.png", self.display_record_box)
        tablet_registered = matching_frame(self.tablet_video, self.out / "06-ipad-registered.png", self.tablet_record_box)
        paired = matching_frame(self.display_video, self.out / "10-pair-ipad.png", self.pair_box)
        display_start, tablet_start = max(0, registered - 6), max(0, tablet_registered - 6)
        duration = paired + 3 - display_start
        assert paired > registered, "The pairing tail must follow the commissioning steps."
        banner = scratch / "banner.png"
        banner_picture(banner)
        filters = "[0:v]scale=1280:960,setsar=1[d];[1:v]scale=720:960,setsar=1[t];[d][t]hstack=inputs=2:shortest=1,pad=2000:1030:0:70:color=0x101415[stack];[stack][2:v]overlay=0:0:shortest=1[v]"
        target = self.out / "omega-star-p3-interactive-walkthrough.mp4"
        subprocess.run([
            "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
            "-ss", str(display_start), "-i", str(self.display_video),
            "-ss", str(tablet_start), "-i", str(self.tablet_video), "-loop", "1", "-i", str(banner),
            "-filter_complex", filters, "-map", "[v]", "-t", str(duration), "-an", "-r", "25",
            "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-threads", "2", str(target),
        ], check=True)
        self.proof["video"] = {"path": str(target), "duration_seconds": duration, "source_alignment": "Independent recordings aligned at their matching registration screenshots", "display_registration_source_seconds": registered, "tablet_registration_source_seconds": tablet_registered, "pairing_source_seconds": paired, "resolution": "2000x1030", "layout": "native desktop shell and independent iPad-sized controller"}
        (self.out / "browser-acceptance.json").write_text(json.dumps(self.proof, indent=2) + "\n")
        print(json.dumps({"video": str(target), "acceptance": str(self.out / "browser-acceptance.json"), "session_id": self.session_id}), flush=True)


def main():
    args = arguments()
    expect.set_options(timeout=25_000)
    args.out.resolve().mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="omega-p3-camera-test-") as temporary:
        scratch = Path(temporary)
        fixture = camera_fixture(args.app, scratch)
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True, args=[
                "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", f"--use-file-for-fake-video-capture={fixture}",
                "--enable-webgl", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
            ])
            run = Recording(args, browser)
            try:
                run.startup()
                run.camera_scan()
                run.advance()
                run.model_and_pair()
                run.labels_pdf()
                run.same_browser()
                run.invalid_and_repeat()
                run.reset_fence()
                run.responsive_and_auth()
                run.close()
            except Exception as error:
                run.failure(error)
                raise
            finally:
                browser.close()
            run.compose(scratch)


if __name__ == "__main__":
    main()
