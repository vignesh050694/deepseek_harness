/**
 * Pure payload vocabulary of the spec-packet domain: a SpecWiz bundle as this
 * harness stores it, and the packets a project board is built from.
 *
 * A packet is an authored specification, not a model's output. Everything here
 * is read from files a person wrote and kept verbatim where it cannot be
 * modelled: {@link SpecPacket.raw} carries the whole `packet.yaml`, so a field
 * this vocabulary has no name for is preserved rather than dropped.
 *
 * Two rules shape the parse this vocabulary describes.
 *
 * **Only `packet.yaml` is required.** Real bundles disagree about filenames
 * (`confirmation-a.md` against `confirmationa.md`), about keys (`themes`
 * against `theme`), and about which companion documents exist at all. A packet
 * missing any of them still parses; what could not be understood is recorded
 * in {@link SpecPacket.warnings} rather than raised.
 *
 * **Nothing is inferred about the work.** This domain does not decide what a
 * packet means, how hard it is, or what order to build it in beyond the
 * dependency edges the packets themselves declare.
 *
 * Free of this package's host-side imports, so the same declarations serve the
 * host through `./types` and the browser through `./client`.
 *
 * @module @deepseek-ai/dsh-spec-packet/types
 */
export {};
//# sourceMappingURL=types.js.map