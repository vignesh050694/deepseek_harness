# UI conventions

The standing answer to "how does this repository build UI", read by every story
development session. Match what is written here; do not introduce a parallel
vocabulary beside it.

## Stack

React 18.2, TypeScript, Vite. No component library — the shared atoms in
`packages/client/ui-primitives` are this repository's own.

## Where components live

| Kind | Location |
|---|---|
| Shared atoms (Button, Input, Menu, Modal, Tooltip, Toast, Pill, …) | `packages/client/ui-primitives/src/` |
| Feature surfaces | `packages/client/ui-<feature>/src/client/` |
| App shell and frame | `packages/client/ui-layout/src/client/` |
| Theme, tokens, stylesheets | `packages/client/ui-theme/src/styles/` |

A new surface is a new `packages/client/ui-<feature>` package, not a folder
inside an existing one. Feature packages compose primitives; they do not
re-implement them.

## Styling

CSS Modules, one `<Component>.module.css` beside each `<Component>.tsx`. Class
names are composed with `clsx`. No Tailwind, no CSS-in-JS, no inline style
objects for anything a class can express.

## Design tokens

Every color, radius, and motion curve comes from a `--dsw-*` custom property
defined in `packages/client/ui-theme/src/styles/design-platform.css`. Dark mode
is the same token names redefined under `body[data-ds-dark-theme]` — components
never branch on theme themselves.

Never hard-code a hex value, an `rgb()`, or a pixel radius in a component
stylesheet. If no token fits, add one to the theme sheet rather than inlining
the literal.

## Boundaries

- `ui-primitives` is pure React and must stay free of cordis imports.
- Primitives own behavior (anchoring, dismissal, focus); feature packages own
  composition and copy.
- Icons come from `packages/client/ui-primitives/src/icons/`.
- User-facing strings live in the feature package's `locales.ts`, never inline
  in JSX.

## Fallback

This repository has established conventions, so the Base UI fallback named in
the story prompt does not apply here. Build on the primitives above.
