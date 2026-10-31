// Dev-only harness: the whole shell signed in as a super admin, with /platform answered by mockServer. Served by
// `npm run dev` at /src/platform/admin/dev/harness.html (?me=<email>, ?empty, ?admin opens it); never built.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../../styles/app.css";
import "../../../styles/human.css";
import { setDataBackend } from "../../../omega/data";
import { fakeData, signedInStatus } from "../../../omega/data/fake";
import { App } from "../../../shell/App";
import { setPlatformTransport } from "../../api";
import { openAdmin } from "../route";
import { mockServer } from "./mockServer";

const q = new URLSearchParams(location.search);
const server = mockServer({ me: q.get("me") ?? undefined, empty: q.has("empty") });
const pause = () => new Promise((r) => setTimeout(r, 120 + Math.random() * 120));
setPlatformTransport(async (method, path, body) => (await pause(), server.handle(method, path, body)));
const { email, name, id } = server.me.person;
setDataBackend(fakeData({ status: signedInStatus({ account: { email, name, personId: id } }) }));
Object.assign(window, { adminMock: server });
if (q.has("admin")) openAdmin();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
