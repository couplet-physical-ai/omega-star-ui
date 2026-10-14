// Omega Star CAD viewer: OpenCascade import off the UI thread.
// In: { format: "step" | "iges" | "brep", buffer: Uint8Array, params }.
// Out: occt-import-js's result with mesh arrays as typed arrays (transferred, not copied).
importScripts("occt-import-js.js");

let ready = null;

onmessage = async (ev) => {
  const { format, buffer, params } = ev.data;
  try {
    ready ??= occtimportjs({ locateFile: (path, dir) => (dir || "") + path });
    const occt = await ready;
    const r = occt.ReadFile(format, buffer, params || null);
    if (!r || !r.success) {
      postMessage({ success: false, error: `OpenCascade could not read this ${String(format).toUpperCase()} file.` });
      return;
    }
    const transfer = [];
    for (const m of r.meshes) {
      const p = new Float32Array(m.attributes.position.array);
      m.attributes.position.array = p;
      transfer.push(p.buffer);
      if (m.attributes.normal) {
        const n = new Float32Array(m.attributes.normal.array);
        m.attributes.normal.array = n;
        transfer.push(n.buffer);
      }
      const i = new Uint32Array(m.index.array);
      m.index.array = i;
      transfer.push(i.buffer);
    }
    postMessage(r, transfer);
  } catch (e) {
    postMessage({ success: false, error: String((e && e.message) || e) });
  }
};
