# Omega Star design system: Raycast red and black

This bundle holds the components, theme, fonts and brand backgrounds for Omega Star, re-skinned in Raycast's red and black. It is not a whole-app design. The structure comes from the real Omega Star client (`client/app/src`): the same CSS variable names, class names, sizes, radii, densities and states. Only the palette, the fonts and the brand art change.

It is meant to be uploaded as-is to a claude.ai/design design-system project. Every preview card starts with a `<!-- @dsCard group="…" -->` line.

## What's here

```
design-system/
├── tokens/
│   ├── tokens.css        CSS custom properties: light (:root, [data-theme="light"]) and dark ([data-theme="dark"])
│   └── tokens.json       the same values as W3C-style design tokens ($type / $value, light+dark modes)
├── fonts/
│   ├── fonts.css         @font-face for Inter and JetBrains Mono (bundled, works offline)
│   ├── InterVariable.woff2   full Inter 4 variable (100–900; keeps cv11/ss01 and the ⌘⇧⌥⌃↵ glyphs), rsms.me/inter
│   ├── JetBrainsMono-latin.woff2, JetBrainsMono-latin-ext.woff2   variable 400–700, Google Fonts
│   └── OFL-Inter.txt, OFL-JetBrainsMono.txt                     SIL Open Font License 1.1
├── components/
│   └── components.css    the app's component classes (.btn, .field, .tab, .chip, .menu, .dialog, …)
├── brand/
│   ├── whoosh-ember.svg       "Ember": dark hero, a billowing red nebula with a hot pink core and dense stars
│   ├── whoosh-distortion.svg  "Rift": dark, a more turbulent cloud with teal and violet shadows and dark dust
│   ├── whoosh-corner.svg      "Corner": a subtle cloud in the top-right corner, for behind the UI
│   ├── whoosh-light.svg       "Light": soft pink clouds and grey stars on #f2f2f2
│   ├── logo-mark.svg          the Ω-with-star mark, #FF6363 on transparent (logo-mark-white.svg: white)
│   ├── logo-mark-small.svg    heavier cut of the mark for 16–24 px
│   ├── logo-tile.svg          the mark on a near-black squircle with a red nebula glow and stars (app tile)
│   ├── logo-lockup.svg        mark + "Omega Star" wordmark, light text for dark grounds (-light.svg: dark text)
│   └── gen-astral.mjs         generator for all of the above and the CSS cloud/star tokens (seeded, no deps)
├── cards/                one self-contained HTML preview per component family (see below)
├── screenshots/          renders of the cards, captured in Copper (WebKit)
└── index.html            links to every card
```

### Cards

| Card | Group | Shows |
|---|---|---|
| `cards/colors.html` | Colors | surfaces, ink, lines, accent ramp, status, tint, space colours, the Raycast source palette, contrast notes |
| `cards/type.html` | Type | type scale `--fs-xs` to `--fs-3xl`, weights, page and dialog headings, eyebrow, mono, tabular numbers |
| `cards/fonts.html` | Type | Inter and JetBrains Mono specimens |
| `cards/spacing.html` | Spacing | spacing, radii, shadows, sizes, motion, plus the density, text-size and corner modifiers |
| `cards/buttons.html` | Buttons | primary / default / ghost / icon / danger / danger solid / chrome × default, hover, active, focus, disabled |
| `cards/fields.html` | Inputs | text, textarea, select, number, search field-button with kbd, settings search, segmented (`.seg`, `.ag-seg`), toggle, checkbox, range, progress, secret field |
| `cards/kbd.html` | Inputs | keycaps, combos, and kbd inside the field-button, menus and the palette footer |
| `cards/pills.html` | Feedback | pills, status, lifecycle / space glyph, count badges, model chips, dots, spinner |
| `cards/feedback.html` | Feedback | toasts and callouts (accent, ok, warn, info), notes |
| `cards/update-pill.html` | Feedback | update pill: available, downloading, indeterminate, installing, ready, failed; wide, compact and corner variants |
| `cards/empty.html` | Feedback | page empty state, no results, agent empty state |
| `cards/sidebar-tabs.html` | Navigation | sidebar column: pinned, today, active, split, child with trail, focus, drop indicator, compact |
| `cards/space-chips.html` | Navigation | space chips with the sliding `.chip-indicator`, chip states, animated demo |
| `cards/toolbar.html` | Navigation | page toolbar (regular and compact), page head, topbar row layout with the space pill |
| `cards/menus.html` | Navigation | context menu and command palette |
| `cards/cards-panels.html` | Layout | cards, stat grid, settings card, side panel, page sheet on the shell, driver cards |
| `cards/dialogs-settings.html` | Layout | dialog with label + control + hint rows, and the Settings window (rail + section) |
| `cards/table.html` | Data | `table.table` and the spreadsheet grid |
| `cards/avatar.html` | Data | image and initials avatars, sizes, presence, stacks |
| `cards/logo.html` | Brand | the Ω-with-star mark, tile and lockup on dark and light, minimum sizes (16/24/32/64), clear space, don'ts |
| `cards/brand.html` | Brand | astral-cloud backgrounds (SVG and CSS), full-bleed and behind a panel, the sidebar and the space chips |

Each card shows the dark (primary) and light themes next to each other. When the window is too narrow for both, they stack. Hover, active and focus are shown as static classes (`.is-hover`, `.is-active`, `.is-focus`) that `components.css` maps to the same rules as `:hover`, `:active` and `:focus-visible`.

## How to preview

You can open any `cards/*.html` straight from disk (`file://`). Fonts and SVGs are loaded by relative path, so they work offline.

Some browsers block fonts on `file://` URLs. If yours does, serve the folder locally:

```sh
cd client/design-system
python3 -m http.server 8000 --bind 127.0.0.1
# open http://127.0.0.1:8000/index.html
```

To use the tokens elsewhere, link them in this order:

```html
<html data-theme="dark">
<link rel="stylesheet" href="tokens/tokens.css">        <!-- also @imports fonts/fonts.css -->
<link rel="stylesheet" href="components/components.css">
```

Any element can carry `data-theme="light|dark"`, `data-color="<space>"`, `data-density="compact"`, `data-text="small|large"` or `data-corners="square|round"` to re-theme the elements inside it.

## Palette sources

| Value | Name | Source |
|---|---|---|
| `#FF6363` | Brand Red ("primary brand color") | [raycast.com/press](https://www.raycast.com/press), Brand Assets colour swatches (also the fill of the logo SVG in the site navbar) |
| `#151515` | Background ("preferred dark background") | [raycast.com/press](https://www.raycast.com/press) |
| `#202123` | Background Alt ("alternate dark background") | [raycast.com/press](https://www.raycast.com/press) |
| `#e6e6e6 #cdcece #9c9c9d #6a6b6c #434345 #2f3031 #1b1c1e #111214 #0c0d0f #07080a` | `--grey-50` to `--grey-900` | `:root` in raycast.com's production stylesheet (`/_next/static/…css`) |
| `#07080a` | `--background` / `--color-bg` (site page background) | same stylesheet |
| `#f4f4f6 #c2c7ca #78787c #5e6366` | `--color-fg`, `-200`, `-300`, `-400` | same stylesheet |
| `#242728` | `--color-border` | same stylesheet |
| `#ff6161 #ffc533 #59d499 #57c1ff` | `--color-red / yellow / green / blue` | same stylesheet |
| Inter / JetBrains Mono | `--main-font: var(--font-inter)`, `--monospace-font: var(--font-jetbrains-mono)` (Geist Mono is also used for some labels) | same stylesheet |
| `#FF2E4E #FF8884 #8A1223 #3A0610 #0A2A36` | whoosh (astral cloud) palette | sampled by eye and by pixel from Raycast's "Red Distortion" wallpapers ([raycast.com/wallpapers](https://www.raycast.com/wallpapers)) and the wallpapers-page hero art. These are approximate. |

Everything was fetched on 2026-10-15. Raycast doesn't publish a light UI palette, so the light theme is derived from the grey ramp above, plus `#f2f2f2` (the press page's light logo-preview background), with darker status hues added so they pass contrast on white.

### Contrast decisions

- **Text on red.** `#151515` on `#FF6363` is 6.3:1, while white on `#FF6363` is only 2.9:1. So text on solid red (primary buttons, the active chip, the accent pill) uses `--accent-ink` `#151515`.
- **Red as text.** On dark, `#FF6363` on `#151515` is 6.3:1. On light, red text and icons use `--accent-text` `#C8303C` (5.3:1 on white).
- **`--ink-2`.** Dark `#9c9c9d` on `#151515` is 6.7:1. Light `#6a6b6c` on white is 5.3:1. `--ink-3` is for placeholders, icons and keycaps only.

## How tokens map to the app

The names are the app's own (`client/app/src/styles/app.css`), so an app stylesheet can switch skins by swapping its `:root` values. Metrics (spacing, type scale, radii, sizes, motion, density, text-size and corner modifiers) are unchanged from the app.

| App variable | App value (light / dark) | This skin (light / dark) | Raycast source |
|---|---|---|---|
| `--bg` (window and shell) | `#F6F8FA` / `#0f1115` | `#f2f2f2` / `#07080a` | grey-900 site background |
| `--panel` (page sheet, controls) | `#FFFFFF` / `#15181e` | `#ffffff` / `#151515` | press "Background" |
| `--panel-2` (wells, headers) | `#F6F8FA` / `#1b1e25` | `#f4f4f6` / `#1b1c1e` | fg / grey-600 |
| `--elev` (menus, palette, dialogs) | `#FFFFFF` / `#1e222a` | `#ffffff` / `#202123` | press "Background Alt" |
| `--ink` | `#161922` / `#eceef2` | `#151515` / `#f4f4f6` | press bg / site fg |
| `--ink-2` | `#525866` / `#a5abb8` | `#6a6b6c` / `#9c9c9d` | grey-300 / grey-200 |
| `--ink-3` | `#868C98` / `#727987` | `#9c9c9d` / `#6a6b6c` | grey-200 / grey-300 |
| `--line` | `#E2E4E9` / `#252932` | `#e6e6e6` / `#242728` | grey-50 / site border |
| `--line-2` | `#CDD0D5` / `#323743` | `#cdcece` / `#2f3031` | grey-100 / grey-500 |
| `--hover`, `--press` | ink at 4.5% / 8.5% (white 5% / 9%) | same recipe on `#151515` / white | |
| `--accent` | `#FF7212` (Exowatt orange) | `#FF6363` | press "Brand Red" |
| `--accent-ink` | `#000` | `#151515` | press bg |
| `--accent-soft`, `--focus-ring`, `--focus` | color-mix of accent | same recipe on red | |
| `--accent-hover` / `--accent-press` | inline `color-mix` in `.btn.primary` | `#FF7070` / `#E65959` (the same mixes, made into tokens) | |
| `--accent-text` (new) | n/a | `#C8303C` / `#FF6363` | AA-safe red for text |
| `--ok` | `#16a34a` / `#34c46e` | `#15803d` / `#59d499` | site green (dark) |
| `--warn` | `#b77f05` / `#e3a92b` | `#9a6700` / `#ffc533` | site yellow (dark) |
| `--bad` | `#dc2626` / `#f26b6b` | `#d1343e` / `#ff6161` | site red (dark) |
| `--info`, `--bad-ink` (new) | n/a | `#2b6fd6` / `#57c1ff`; `#fff` / `#151515` | site blue |
| `--tint` / `--tint-ink` | `#ff7212` / `#000` (per space) | `#FF6363` / `#151515` | press red |
| `[data-color]` spaces | orange, amber, green, blue, purple, pink, slate, red | same keys, Raycast-toned hues | site hues + derived |
| `--font` | Inter (Exowatt stand-in for Helvetica Neue) | Inter | site `--main-font` |
| `--mono` | `ui-monospace, SF Mono…` | JetBrains Mono, then Geist Mono, then system (ligatures off on `code`/`.mono`, so `--token` names stay legible) | site `--monospace-font` |
| `--shadow-*`, `--scrim` | | same shapes, black-based, slightly deeper dark scrim | |
| `--s-*`, `--fs-*`, `--r-*`, `--radius*`, `--toolbar-h`, `--control-h`, `--row-h`, `--hair`, `--ease*`, `--dur-*` | | unchanged (adds `--fs-3xl` 32px, `--r-btn` 7px, `--r-pill`, `--chip` 34px, `--side-w` 248px, `--fw-*`, `--lh-*`) | |
| `--whoosh-1`, `--whoosh-2`, `--whoosh-corner`, `--whoosh-base`, `--whoosh-blur`, `--whoosh-stars`, `--whoosh-stars-size`, `--whoosh-grain` (new) | n/a | astral clouds (layered radial gradients) and star fields, light and dark; generated by `brand/gen-astral.mjs --css` | Raycast's red wallpaper palette |
| `--rc-*` (new) | n/a | the raw Raycast palette, theme-independent | press + site CSS |
| `--tab-hover`, `--tab-on-bg`, `--tab-on-shadow`, `--sheet-ring`, `--rail-bg`, `--set-card-bg` (new) | the app writes these as `:root[data-theme="dark"] .tab…` overrides | per-theme tokens, so a light subtree inside a dark page renders correctly | |

The app keeps Exowatt's `--ex-*` brand variables. This skin doesn't use them.

## Whooshes: astral clouds (brand backgrounds)

Collin asked for Raycast's red "whoosh" art, then for it to read "more astral cloud than parallel lines, more stars too". The whooshes are now red nebulae: soft, billowing cloud masses with wispy edges and dark dust lanes, a hot pink core, violet and teal shadows for depth, and dense star fields. They are recreated, not copied: no Raycast image files are in the bundle. The file and token names (`whoosh-*`) are unchanged so nothing that links them breaks.

- **SVG** (`brand/whoosh-*.svg`, 19–29 KB each, `viewBox 0 0 1600 900`, `preserveAspectRatio="xMidYMid slice"`, no rasters). Each cloud layer is an ellipse with a radial-gradient falloff run through an SVG filter: low-frequency `feTurbulence` + `feDisplacementMap` billows its edges, a second fractal-noise pass becomes its alpha (wisps and holes), and a light blur softens it. About ten layers stack per file: ambient glow, violet / teal shadows, the red body, a screen-blended hot core, ridged filaments (`type="turbulence"`), and dark dust lanes. A faint grain on top dithers gradient banding. Stars (about 1,400 in Ember and Rift) are zero-length round-capped path segments, bucketed by size, brightness and tint (white, warm pink, a little blue; grey and red on Light), placed by rejection sampling so they crowd into the cloud and thin out elsewhere; the brightest few get a glow and a four-point twinkle. Use them as `background: url(brand/whoosh-ember.svg) center / cover`, or with `.bg-whoosh-svg`, which switches to `whoosh-light.svg` under `data-theme="light"`.
- **Regenerate** with `node brand/gen-astral.mjs` (rewrites every `brand/*.svg`) or `node brand/gen-astral.mjs --css` (also rewrites the generated blocks between the `@astral-css` markers in `tokens/tokens.css`). The RNG is seeded, so output is reproducible.
- **CSS only.** Tokens `--whoosh-1` (hero), `--whoosh-2` (teal shadows) and `--whoosh-corner` (subtle, for behind the UI) are stacks of irregular radial-gradient lumps scattered along a curved spine and coloured by distance from the hot core, plus dark dust specks, shadows and an ambient glow. Lumps are sized in px so they stay round in wide boxes. `.bg-whoosh`, `.bg-whoosh-2` and `.bg-whoosh-corner` paint the cloud on a blurred `::before` (`--whoosh-blur`) and the stars on a crisp `::after`: `--whoosh-stars` is 24 one-dot layers, each tiled at a different prime size (`--whoosh-stars-size`), so there is no visible grid; a radial mask crowds them toward the cloud. `--whoosh-grain` dithers banding. Light themes get pink clouds and grey stars from the same tokens. Add `.flip` to mirror a cloud, which puts the corner cloud under a left sidebar.
- **Contrast.** Keep reading text on solid surfaces (`.card`, `.stage-wrap`, `.menu`, `.dialog`). `.on-whoosh` (72% panel plus an 18px backdrop blur) is for chrome such as the field-button and secondary buttons, not paragraphs. Large display text can sit straight on a cloud; for body copy, add a scrim (the index hero uses a left-to-right `rgba(7,8,10,.88 → 0)` gradient) so stars don't run through the letters. `cards/brand.html` shows the sidebar, tabs, space chips, a page sheet, cards, a menu and a hero on top of the clouds in both themes.
- **Performance.** SVG filters cost a few hundred ms to rasterise once, then the browser caches the image. The CSS version is one blurred pseudo-element plus a star layer per surface; prefer `.bg-whoosh-corner` or the SVG for large, long-lived app backgrounds.

## Logo

The mark is the app icon's bold Greek capital Omega with a five-point star in its bowl (geometry from `client/packaging/icon/gen-svg.mjs`), in Raycast red `#FF6363`. `logo-tile.svg` is the app tile: the mark on a `#1b1b1d → #07080a` squircle with a faint red nebula, a glow behind the star and a few small stars around it. `logo-lockup.svg` / `logo-lockup-light.svg` set the mark beside "Omega Star" in Inter Semibold, outlined (no font needed), caps at 60% of the mark height and centred on it. Use `logo-mark-small.svg` at 16–24 px. Clear space is half the mark height on every side. Don't drop the star, recolour, stretch, rotate, add effects, or put the red mark on red. `cards/logo.html` shows all of it; `.avatar.logo` puts the mark in an avatar (used for the Omega driver card).

## Uncertain or worth a look

- **Danger vs accent.** Raycast's status red (`#ff6161`) and brand red (`#FF6363`) are almost the same colour. In dark mode, `--bad` and `--accent` are therefore nearly identical. Danger is told apart by context (outlined `.btn.danger`, `.pill.bad` tint, menu placement), not by hue. A distinct danger hue would be a departure from Raycast's palette.
- **Light theme is derived.** Raycast publishes no light UI palette; see the sources above.
- **Raycast's own primary buttons are white or neutral.** Red is mostly their logo and art. Using red as the UI accent follows the brief ("the red and black of Raycast's branding").
- **Whoosh hues are approximate** (sampled from wallpaper previews). The CSS clouds are an approximation of the SVG ones: radial gradients can't make wisps, so for hero art prefer the SVGs.
- **Feedback addressed (Collin):** the whooshes were "parallel lines"; they are now astral clouds with many more stars. The logo now carries the star motif everywhere (mark, tile, lockup, index hero, the agent avatar in the drive card).
- **Update pill.** In the app, the pill's fill comes from the space hue via `--upd-fill` / `--upd-ink`. Here it defaults to the accent; `update-pill.html` shows the override.
