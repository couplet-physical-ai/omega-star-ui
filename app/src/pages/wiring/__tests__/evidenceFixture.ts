import type { EvidenceLoad } from "../evidence";

export const evidenceFixture: EvidenceLoad = {
  error: null, rejected: 0, truncated: false,
  evidence: {
    contract: "exowatt-wiring-evidence@1", site_code: "X04R1-WIR-BENCH-01", variant: "bench",
    scenario: "wiring-bench/X04R1", wiring_hash: `sha256:${"a".repeat(64)}`, classification: "simulated",
    source_repo: "https://github.com/Exowatt-ExoDyne/wiring",
    documentId: "019a3d67-0000-7000-8000-000000000001", publishedAt: "2026-10-16T11:00:00Z",
    power: { available: true, note: "Steady-state model, not a protection study.",
      poi_w: { value: 19921.08, source_status: "illustrative", source: "model" },
      modules: { total: 12, energised: 12, exporting: 12, curtailed: 0 },
      losses: [{ stage: "Unspecified cable losses", w: { value: null, source_status: "unresolved", source: "No conductor data" } }] },
    network: { connections: 29, endpoints: 17, rings: 3, note: "Offline topology, not live telemetry." },
    bom: { note: "Illustrative design; not a released procurement BOM.", unspecified_connections: 2,
      equipment: [{ type: "p3_module", label: "P3 module", count: 12, source_status: "illustrative" }],
      cables: [{ spec_id: "spec:cu-eth", description: "Copper Ethernet", plane: "network", part_number: null, length_source_status: "illustrative", count: 3, length_m: 83, length_unknown: 1, spec_status: "unresolved" }] },
  },
};
