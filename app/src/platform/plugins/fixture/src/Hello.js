// The fixture plugin's one expose. Its hook only works when it shares the host's React (a second copy
// throws "Invalid hook call"). Plain JS with jsx() calls, so the build needs no JSX transform.
import { useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";

export default function Hello({ name = "plugin" }) {
  const [n, setN] = useState(0);
  return jsxs("button", {
    type: "button",
    "data-testid": "fixture-hello",
    onClick: () => setN(n + 1),
    children: [jsx("span", { children: `Hello, ${name}` }), ` · clicked ${n}`],
  });
}
