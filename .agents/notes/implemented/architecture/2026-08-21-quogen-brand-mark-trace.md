# Agent Note: quogen brand art traced from a raster wordmark

Status: implemented

## Problem

The brand art was split across five surfaces carrying two different identities: `apps/web` and the sidebar had been rebranded to Cadence, while `website/` still shipped the DeepSeek fish and wordmark. The replacement art arrived as `logo.png` — a 387×116 screenshot crop of a "quogen" wordmark: 8-bit RGB with no alpha, white glyphs with a soft drop shadow on a noisy near-black background.

That file cannot be dropped into any of those slots. Every existing mark is an SVG whose fills ride `currentColor` so one asset serves light and dark; a raster with a baked background paints a dark rectangle on light surfaces, and keying the background to alpha only moves the failure (white glyphs vanish on light). The favicon slots additionally require SVG, and the scheme-aware favicon behavior is a settled decision.

## Decision

`BrandMark` and `BrandWordmark` in `dsh-client-ui-primitives` hold cubic-Bezier traces of `logo.png`, and the same geometry backs `website/public/wordmark.svg`, `website/public/favicon.svg`, and `apps/web/public/favicon.svg`. Ink rides `currentColor` in the components and the site wordmark; both favicons keep the `prefers-color-scheme` rule that paints the mark white on a dark tab strip.

**Every contour of a mark is a subpath of one `<path>` element**, with `fill-rule="evenodd"` on the `<svg>`. The rule only knocks holes within a single path: split across sibling `<path>` elements, each counter paints solid over its own bowl and `q`, `o`, `g`, and `e` render as blobs. The `BrandMark` unit test pins one path element holding two `M` subpaths, because the failure is invisible to any check that treats the contours as independent shapes.

`FishLogo` is now `BrandMark` and draws the `q` monogram inside a square 50×50 box. A wordmark cannot serve an icon slot, and the `q` glyph's 32:44 portrait ratio would otherwise drive the hero headline and sidebar rail; the square box is what callers size against, so the glyph's own proportions stay a presentation detail. The favicons carry the monogram rather than the wordmark, which is illegible at 16px.

The trace is a reconstruction, not the original artwork: outlines land within 0.1% of the source's ink area at 97.8% IoU against a 4×-supersampled threshold mask. Letterform detail below that tolerance is invented, so the raster source stays the reference until real vector artwork exists.

## Alternatives considered

**Ship the PNG as-is, or alpha-keyed.** Both were rejected for the same reason in two forms: the source is monochrome white-on-dark, so it can only be correct against one background. As-is it is a dark plate on light surfaces; alpha-keyed the glyphs disappear there instead. Neither can satisfy the `currentColor` slots or the SVG-only favicon slots.

**Redraw the wordmark in a matching geometric sans.** Rejected as unverifiable: the source font is unidentified, and substituting a lookalike changes the letterforms while claiming to reproduce them. Tracing keeps the measured error bounded and stated.

**Keep the wordmark in the icon slots.** Rejected — at rail and favicon sizes a 3.68:1 lockup is an unreadable smear, and forcing it into a near-square slot distorts it.

**Keep the name `FishLogo`.** Rejected under the pre-release stance: a component named for art it no longer draws misleads every later reader, and the rename touches five references.

## Consequences

Documentation gates verify the renamed path, and the `ui-primitives` README records the traced provenance under its known limitations. The sidebar lockup narrows from 182×24 to 88×24 at the default `size`, and the hero mark becomes square where the fish was 34×25 — both are unverified against the running GUI here, so the layout may want a `size` adjustment.

Two `ui-sidebar` DOM snapshots were re-recorded. The `renders the expanded column in the default locale (zh, no setLocale)` snapshot still holds the superseded wordmark: it fails for unrelated in-flight locale reasons, and re-recording it would have baked that failure in. It picks up the new geometry when that work lands.

The measured accuracy is against a thresholded raster, so it scores the silhouette and not the drop shadow or bevel the source carries. A future exact vector export replaces all five surfaces at once from the same geometry.
