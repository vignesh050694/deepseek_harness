/**
 * Runtime constructors and error vocabulary for the spec-packet domain.
 * @module @deepseek-ai/dsh-spec-packet/runtime
 */
import { HarnessError } from '@deepseek-ai/dsh-llm';
/**
 * Brand a string as a bundle id.
 * @param id - raw bundle identifier.
 * @returns the same string with the compile-time brand.
 */
export function SpecBundleId(id) {
    return id;
}
/**
 * Brand a string as a packet id.
 * @param id - raw packet identifier.
 * @returns the same string with the compile-time brand.
 */
export function SpecPacketId(id) {
    return id;
}
/** Error returned by the spec-packet domain boundary. */
export class SpecPacketError extends HarnessError {
    /**
     * @param message - human-readable rejection reason; never carries archive content.
     * @param code - stable machine-routable classification.
     */
    // Keep the constructor to narrow HarnessError's string code at this boundary.
    // oxlint-disable-next-line typescript/no-useless-constructor -- type-only narrowing
    constructor(message, code) {
        super(message, code);
    }
}
//# sourceMappingURL=runtime.js.map