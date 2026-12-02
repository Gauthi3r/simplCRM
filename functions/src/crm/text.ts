/**
 * Text checks shared by more than one CRM input boundary.
 */

/**
 * C0, plus DEL, so NUL, CR and LF are covered without listing them separately.
 *
 * A scan rather than a character-class regex on purpose: a regex holding literal
 * control characters trips `no-control-regex`, and that rule is right that such a
 * regex is almost always a typo. Saying it in code makes the intent legible
 * instead of suppressed. Shared by the account-id parser in `./api` and the
 * OAuth guards in `./mcp-oauth`, which screen redirect addresses and client
 * names with it.
 */
export function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Characters that change how text around them is shown without being seen
 * themselves: C1 controls (U+0080 to U+009F), zero-width characters and
 * direction marks (U+200B to U+200F), and the bidirectional embeddings,
 * overrides and isolates (U+202A to U+202E, U+2066 to U+2069). A name holding
 * one can read as something other than what it is, so the consent screen
 * refuses them outright.
 */
export function hasInvisibleOrBidiCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (
      (code >= 0x80 && code <= 0x9f) ||
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}

/** A code short and plain enough to log: an error code, never a message. */
const LOGGABLE_CODE = /^[A-Za-z0-9_.-]{1,64}$|^auth\/[a-z-]{1,60}$/;

/**
 * What a log line may say about an unexpected error: its class name and its
 * code. Never the message or the stack, which for a Firestore or Auth failure
 * can carry a document path, and so an account id.
 */
export function failureSummary(error: unknown): { kind: string; code: string | null } {
  const kind =
    error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(error.name) ? error.name : typeof error;
  const raw = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  const code = typeof raw === "number" && Number.isInteger(raw) ? String(raw) : raw;
  return { kind, code: typeof code === "string" && LOGGABLE_CODE.test(code) ? code : null };
}
