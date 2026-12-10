---
name: theme-creator
description: >-
  Create, update, or audit pluggable color themes for ohmyagent from a DESIGN.md,
  brand color specification, or YAML palette. Enforces the project's 19-token
  theme schema, Light/Dark WCAG contrast rules, and automated validation via
  `npm run validate:themes` and `npm run test:themes`.
---

# ohmyagent Theme Creator

Use this skill whenever the user wants to add a new color theme, adapt a `DESIGN.md` / color palette into an ohmyagent theme, or audit/fix an existing theme.

## Architecture & Invariants

ohmyagent uses a pluggable **color-token-only** theme system:

1. **Registry**: `apps/web/src/themes.ts` registers each theme as `{ id, label }`.
   - `id` must match `^[a-z][a-z0-9-]*$` (e.g. `apple`, `meta`, `pinterest`, `linear`).
   - `label` is the user-facing name shown in `Settings → General → Appearance → Theme`.
2. **Stylesheet**: `apps/web/src/styles.css` defines one `:root[data-palette="<id>"] { ... }` block per registered theme.
   - **Color tokens only**: Never override `font-family`, `font-size`, `line-height`, `letter-spacing`, `--radius-*`, `--border`, `--depth`, `--noise`, or layout dimensions inside a palette block. All themes share the same typography, radii, and shell geometry.
   - **Derived tokens**: `--surface`, `--surface-hover`, `--surface-control`, and all daisyUI `"pi"` theme variables (`--color-base-*`, `--color-primary`, `--color-accent`, etc.) are derived automatically from the 19 required tokens—do not redefine them per theme.
3. **Single Source of Truth Schema**: `scripts/theme-schema.json` defines all 19 required tokens and 5 WCAG contrast rules.
4. **Automated Validator**: `scripts/validate-themes.mjs` (`npm run validate:themes`) enforces registry ↔ CSS parity, token completeness, zero disallowed properties, `light-dark()` usage, and WCAG contrast ratios.

## Token Mapping Guide (from DESIGN.md / Palette Spec)

Read `scripts/theme-schema.json` first, then map the source design spec to all 19 required tokens:

| Category | Token | Light Mode Guidance | Dark Mode Guidance |
| --- | --- | --- | --- |
| **Text** | `--ink` | Primary ink (e.g. `#1d1d1f`, `#0a1317`) | High-contrast light ink (`#ffffff`, `#f1f4f7`) |
| **Text** | `--muted` | Secondary/caption ink (`>= 3.5:1` on `--canvas`) | Muted light ink (`>= 3.5:1` on `--canvas`) |
| **Surface** | `--canvas` | Main page/dialog surface (`#ffffff` or near-white) | Deep dark canvas (`#000000`, `#14171a`, `#1a1a17`) |
| **Surface** | `--rail` | Sidebar, `.app-tabs` track, `--surface` cards (distinct from `--canvas`) | Elevated dark rail (`#1b1f24`, `#252527`) |
| **Surface** | `--selected` | Active sidebar item, active tab, slider track (1 tonal step deeper than `--rail`) | Elevated dark selection (`#2a2a2c`, `#313840`) |
| **Surface** | `--hover` | Translucent tint (`rgb(... / 6%–8%)`) for ghost button / tab hover | Translucent light tint (`rgb(255 255 255 / 8%)`) |
| **Surface** | `--bubble` | User chat bubble surface (soft brand tint or parchment) | Dark elevated bubble surface |
| **Surface** | `--input` | Chat composer fill (`#ffffff` or pearl surface) | Dark elevated composer fill |
| **Surface** | `--editor-fill` | Code / editor fill (usually `--rail` or subtle neutral) | Dark code / editor fill |
| **Border** | `--line` | Hairline structural divider (`#e0e0e0`, `#ced0d4`) | Subtle dark divider (`rgb(255 255 255 / 15%–16%)`) |
| **Border** | `--stroke` | Subtle container stroke (`#f0f0f0`, `#dee3e9`) | Subtle dark stroke (`rgb(255 255 255 / 12%)`) |
| **Border** | `--field-border` | Explicit checkbox / search input border | Visible dark field border (`#48484a`, `#4b5561`) |
| **Interactive** | `--accent` | Primary brand interactive color (links, focus ring, sliders, active select border) | Brightened brand accent for dark backgrounds |
| **Interactive** | `--action` | Primary CTA button background (`.btn-primary`) | Primary CTA background (`>= 4.5:1` with `--on-action`) |
| **Interactive** | `--on-action` | CTA button text (typically `#ffffff` or dark ink) | Same or `light-dark(...)` ensuring `>= 4.5:1` |
| **Interactive** | `--action-hover` | Darker/focused primary CTA hover | Brighter primary CTA hover on dark |
| **Status** | `--error` | Accessible destructive red | Bright red for dark canvas |
| **Status** | `--success` | Accessible success green | Bright green for dark canvas |
| **Status** | `--warning` | Accessible warning amber/orange | Bright amber/orange for dark canvas |

### Contrast & Distinctness Rules

Every theme must satisfy in **both** Light and Dark modes:
- `--ink` on `--canvas` `>= 4.5:1`
- `--ink` on `--rail` `>= 4.5:1`
- `--ink` on `--selected` `>= 4.5:1`
- `--muted` on `--canvas` `>= 3.5:1`
- `--on-action` on `--action` `>= 4.5:1`
- Light `--rail` and dark `--canvas` should be visually distinct from other registered themes.

## Step-by-Step Procedure

1. **Inspect current registry & schema**:
   - Read `scripts/theme-schema.json` and `apps/web/src/themes.ts`.
2. **Extract palette**:
   - Map colors from the user's `DESIGN.md` / YAML / color list into all 19 required tokens using `light-dark(<light>, <dark>)`.
   - If the source spec omits status colors (`--error`, `--success`, `--warning`) or dark surfaces, derive harmonious, WCAG-compliant values that fit the brand's temperature (cool/neutral/warm).
3. **Register & implement**:
   - Add `{ id: '<id>', label: '<Label>' }` to `themes` in `apps/web/src/themes.ts`.
   - Add `:root[data-palette="<id>"] { ... }` to `apps/web/src/styles.css` right after the existing palette blocks.
   - Update `docs/DESIGN.md` (the theme list in `## 视觉`).
   - Update `tests/themes.test.mjs` (expected option labels, theme ID loop, and distinct rail/background counts).
4. **Validate & test**:
   - Run `npm run validate:themes` — fix any missing token, disallowed property, or contrast failure.
   - Run `npm run check && npm run lint && git diff --check`.
   - Run `npm run test:themes` (builds the web bundle and verifies all themes in headless Chrome across Light/Dark, select focus ring, typography invariance, 390px layout, and persistence).
