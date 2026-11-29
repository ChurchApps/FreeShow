# Modern interface

FreeShow ships two layouts. The classic one lives in `MainLayout.svelte` and its
original components. The modern one is a new top bar and panel frame around the
same pages, so shows, slides, the drawer, outputs and settings all keep working.

## Switching

- Open Settings, then General, then Interface style.
- Choose Classic or Modern.

The choice is saved as the local setting `uiStyle` (`classic` or `modern`) and
is not synced to other devices. `App.svelte` renders `ModernLayout` when the
setting is `modern` and `MainLayout` otherwise. The setting defaults to classic,
so existing installs keep their current layout until someone switches.

## Personality

The modern layout draws on live production language rather than a generic dashboard:

- The top bar carries the FreeShow wordmark, tabs with an accent cue line under the active page, and a broadcast ON AIR pill while presenting. All type uses the active theme font.
- The preview has a LIVE or STANDBY strip with a status LED, so output state is readable at a glance.
- The workspace uses a soft accent wash and a 26px dot grid behind the slides.
- Active tabs and rows use channel-strip details: a short accent underline, a small LED, and inset highlights on panels.
- Timings and shortcut chips follow the theme font and size like the rest of the interface.

## Files

- `interfaceStyle.ts` (`src/frontend/utils/`): the `uiStyle` helpers. They set
  `data-ui` on `<html>`, which scopes every modern style rule.
- `modern/ModernLayout.svelte`: the panel frame. It reuses `Projects`,
  `Navigation`, `Show`, the editor, the stage, the drawer and the preview.
- `modern/components/ModernSplash.svelte`: the modern start screen shown when
  no show is open.
- `modern/components/ModernTopBar.svelte`: navigation tabs, page context,
  quick search, the present button, profile menu and the style switch.
- `modern/components/ui/`: the shared primitives (`Button`, `Badge`, `Switch`,
  `Kbd`). They follow shadcn conventions: a `variant` and `size` prop, plus a
  class passthrough.
- `public/theme.css`: the token layer. Scales, surfaces, text, lines, states and
  shape, all loaded before `modern.css`.
- `public/modern.css`: overrides that restyle existing components such as
  inputs, popups, drawer tabs and slide thumbnails.
- `utils/theme.ts`: resolves a theme to `dark` or `light` by luminance and sets
  `data-scheme` on `<html>`. `theme.css` uses it to order surfaces, because in a
  light palette "primary-darker" is lighter than "primary". The same file writes
  the `ui` fields from the theme as CSS properties: density, radius and the
  status colors.

## Design tokens

Tokens are derived from the active theme with `color-mix`, so custom themes keep
working. Changing the theme in Settings updates the layout immediately.

Chrome type is a fixed pixel scale (`--ui-fs-xs` to `--ui-fs-xl`) so a theme font
size cannot break the toolbar. `--ui-font` starts with the theme family and falls
back to the system sans stack. Live, standby, success and danger are semantic and
do not follow the theme.

`theme.css` defines:

- scales: `--ui-space-*`, `--ui-fs-*`, `--ui-radius-*`, `--ui-row`,
  `--ui-control`, `--ui-topbar`
- surfaces: `--ui-chrome`, `--ui-canvas`, `--ui-panel`, `--ui-panel-deep`,
  `--ui-panel-raised`, `--ui-sunken`
- text: `--ui-text`, `--ui-muted`, `--ui-subtle`
- lines and states: `--ui-border`, `--ui-border-strong`, `--ui-hover`,
  `--ui-selection`, `--ui-accent-soft`, `--ui-accent-border`
- semantic: `--ui-live`, `--ui-standby`, `--ui-ok`, `--ui-danger`
- shape: `--ui-shadow`, `--ui-shadow-sm`

A theme can override these without touching CSS. `Themes.ui` accepts `scheme`,
`density`, `radius`, `selection`, `live`, `standby` and `danger`. Density and
radius set `data-density` and the radius properties; the status colors set the
semantic properties. `Themes.ui.scheme` overrides luminance detection.

The accent is the theme's `--secondary`, used for primary actions and the active
indicator. Selection uses `--ui-selection`, a muted mix of the accent and the
canvas, so a page is not covered in brand color.

Review shots live in `docs/modern-ui/review`. `scripts/modern-screenshots.mjs`
rebuilds them from the built app.

## Adding a component

Use the primitives in `modern/components/ui` and the tokens above instead of
hardcoded colors. Legacy selectors are restyled from `modern.css` under
`html[data-ui="modern"]`, which keeps the classic layout untouched.
