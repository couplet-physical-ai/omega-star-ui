# @exowatt/omegastar-ui

Omega Star's reusable flow and human page kits, icons and primitives for plugin pages and standalone harnesses. The app consumes the same source through compatibility shims; existing `ui/flow`, `ui/human` and `shell/Icon` imports keep their original names.

```tsx
import { FlowPage, FlowSection, HumanSection, Icon, PageHeader, Status } from "@exowatt/omegastar-ui";
import "@exowatt/omegastar-ui/styles.css";
```

`FlowSection` (`f-*` flow layout) and `HumanSection` (`h-*` human content block) are deliberately distinct package exports, as are `FlowSectionProps` and `HumanSectionProps`. The app's respective `ui/flow` and `ui/human` shims still export each one as `Section`. Other overlapping kit names are `FlowEmpty` / `HumanEmpty` and `FlowTone` / `HumanTone`. Human-only `IconButton` and `ConfirmDialog` are exported as `HumanIconButton` and `HumanConfirmDialog` to keep the root namespace clear for primitives.

The bundled stylesheet contains both `flow.css` and `human.css`. Load it once after your host's tokens. For a standalone demo without host tokens, import `@exowatt/omegastar-ui/tokens.css` **before** `styles.css`; do not load these fallback tokens inside Omega Star, whose own design tokens already define light, dark, density and space accent colors. Kit classes such as `f-*` and `h-*` retain their existing DOM/CSS contract. `src/styles.css` is the concatenation of `src/flow/flow.css` then `src/human/human.css`; regenerate it when either source stylesheet changes.

Pure formatting, vocabulary, event descriptions, icons and components live in this package. The app alone supplies replay-aware `When`, `EventLine`, `LivePill` and its system-browser `OtherApps` adapter, because those call `omega/replay/clock` or Tauri shell APIs. The package's `OtherApps` defaults to a browser tab, or accepts `onOpen` from the host. The human formatter defaults to the local time zone; the app's `ui/human/format` shim injects its replay display-zone resolver. These host adapters are intentionally **not** part of the portable package API.
