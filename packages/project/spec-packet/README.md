# @deepseek-ai/dsh-spec-packet

Authored specification bundles as the requirement a run is built from.

A story normally carries a sentence a person typed. A SpecWiz packet carries a specification someone wrote — transactions, guards, acceptance criteria, open decisions, screens, protected paths, and the prose behind each. This domain reads an uploaded archive of those, stores what it found, and turns a selection of them into the stories the board already knows how to run.

## Service API

`ctx.specPackets` (`SpecPacketService`), Remote namespace `specPackets`.

| Method | Purpose |
|---|---|
| `import({ projectId, name, dataBase64 })` | Expand the archive, parse every packet, store it. Returns everything found — conflicts and warnings included. |
| `list({ projectId? })` | Stored bundles, newest first. |
| `get({ bundleId })` | One bundle and its packets, in dependency order. |
| `files({ packetId, roles? })` | One packet's documents. Served apart from the packet so a board listing sixteen packets does not carry a megabyte of prose. |
| `createStories({ bundleId, selections })` | Turn selected packets into project stories, in dependency order. |
| `delete({ bundleId })` | Remove a bundle and everything stored under it. |

**Importing is not scheduling.** `import` stores; nothing becomes work until `createStories` is called with an explicit selection. An operator sees every packet's risk tier, classification, and unresolved prerequisites before any of it is queued.

## What survives the parse

`packet.yaml` is the only required file. Everything else is optional, matched after normalization, and read through alias lists — because real deliveries disagree with each other. Across one customer's bundles the same tool emitted `confirmation-a.md` and `confirmationa.md`; `themes` and `theme`; `revision` in some packets and `module`+`sequence`+`date` in others. One packet ships no prototype, no ITAR scan, and no second confirmation.

So a packet the parser only half understood is **stored with warnings**, never rejected. `SpecPacket.raw` holds the whole manifest verbatim, so a field this vocabulary has no name for survives for a later reader.

When a manifest does not parse at all — one real delivery carried a `count: 4` mapping key indented level with the sequence items above it — `salvageManifest` recovers the self-contained top-level fields so the packet still reaches the board with its identity, family and title, carrying a warning that its transactions and guards were **not** recovered. Block scalars and nested structures are dropped rather than guessed at: a half-recovered guard list is worse than an absent one.

## Archive safety

Deliveries are archives of archives, so expansion recurses. Four bounds, all configurable: total entries, total uncompressed bytes, one file's bytes, and nesting depth. A zip bomb fails the byte ceiling long before it fails the host.

Two path rules are not configurable. A path may not be absolute and may not traverse upward, both checked on the **normalized** path after backslashes are folded — `..\..\etc` is the same attack as `../../etc` and only one of them looks like it.

## Duplicates and order

A delivery ships each family's archive with its prerequisites included, so the same packet legitimately arrives twice. Identical copies are collapsed silently by a hash taken over the file names **within** the packet directory — hashing the bundle path would make every such copy a conflict. Copies whose content differs keep the first and report the collision, because picking one silently would hide that two versions of a specification are in circulation.

Build order comes from the packets' own `depends_on` edges. A reference outside the bundle is an external prerequisite the target system already has, not a broken bundle: the edge is dropped from the ordering and kept on the packet. A cycle is reported as a conflict and its members appended, because a bundle a person can read and correct beats a bundle whose packets silently vanished.

## Durability

Four tables, not a global list. A real bundle is roughly a megabyte across a hundred-odd files, with single documents near fifty kilobytes. The neighbouring domains keep state in a global singleton rewritten whole on every mutation — putting specification text there would make every kanban drag rewrite a megabyte. So `bundles` and `packets` hold what a listing needs, `files` holds one row per document, and `sources` holds the uploaded archive itself (turn off with `retainSource: false`).

## Inspecting a bundle without the app

```sh
pnpm tsx scripts/inspect-spec-bundle.ts <archive.zip>
```

Prints packets, families, risk and classification tags, dependency edges with external prerequisites marked, build order, conflicts and warnings. Structure and counts only, never specification prose — which is what makes it safe to paste from a controlled bundle when reporting a parser gap.

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `maxEntries` | `5000` | Files recovered from one archive, across every nesting level. |
| `maxTotalBytes` | `268435456` | Total uncompressed bytes. |
| `maxFileBytes` | `33554432` | One recovered file's bytes. |
| `maxDepth` | `3` | How many archives deep to descend. |
| `retainSource` | `true` | Whether the uploaded archive itself is kept for a later re-parse. |

## Events

`spec-packet/imported` fires after every packet, document and archive row is durable. The package invariant checks the relation it carries: a bundle's `order` against the packets stored with it, since a key in one and not the other is a packet that silently never becomes work, or an order entry that schedules nothing.

## Model Experience

None, as the domain reads and stores authored specification files for an operator to schedule; it registers no prompt, tool schema, result, or session event, and the packets it stores reach a model only through `dsh-story-run`, which owns that rendering.

#### KV Cache effect

Independent: nothing in this package enters a model request, so no prefix is appended, replaced, or invalidated by importing, reading, or deleting a bundle.

## Known Limitations and Deferred Work

- **Re-import is not reconciliation** — importing a corrected archive creates a second bundle rather than updating the first, so stories already created still point at the original packets. The uploaded archive is retained to make a future reconciliation possible; nothing consumes it yet.
- **`salvageManifest` recovers only scalars** — a packet whose manifest fails a strict parse reaches the board with its identity but no transactions, guards, or acceptance criteria, and the run built from it therefore has no AC gate. The warning says so; nothing enforces that a person acts on it.
- **Conflicts do not block scheduling** — two differing copies of a packet keep the first and report the collision, but `createStories` will still schedule it. Choosing between the versions is left to the operator reading the import preview.
- **`scenarios.yaml` is stored, not parsed** — the acceptance ids this domain knows come from `packet.yaml`. The scenario bodies (given/when/then, levels, fixtures) are carried into the checkout verbatim for the review agent to read, and are not modelled here.
