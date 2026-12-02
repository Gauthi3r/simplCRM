/**
 * The app's one capitalisation rule (web/AGENTS.md, "Copy").
 *
 * Titles of components are Title Case: card and section titles, stat card
 * labels, tabs, nav items, filter options, menu items, sheet and dialog
 * titles, pills and buttons. Standard Title Case: every word capitalised
 * except these small words, which stay lower case unless they come first or
 * last ("Running by Itself", "Where Sign-ups Come From").
 * Full sentences (page headlines, empty and error messages, tooltips,
 * toasts, placeholders, captions) stay sentence case.
 *
 * This file only checks; copy is written in Title Case by hand, never
 * transformed at runtime, because a transform cannot know "iPhone" or
 * "SimplCRM".
 */

export const TITLE_CASE_SMALL_WORDS: ReadonlySet<string> = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "of",
  "to",
  "by",
  "in",
  "on",
  "for",
  "from",
  "with",
]);

/** Leading and trailing punctuation that is not part of a word. */
const EDGE_PUNCTUATION = /^[("'“‘[]+|[)"'”’\],.:;!?…]+$/gu;

function startsLowercase(word: string): boolean {
  return /^\p{Ll}/u.test(word);
}

function startsUppercase(word: string): boolean {
  return /^\p{Lu}/u.test(word);
}

/** "iPhone", "eBay": a lower-case start with a capital inside is a name, written as its owner writes it. */
function isCamelName(word: string): boolean {
  return /^\p{Ll}+\p{Lu}/u.test(word);
}

/**
 * The words of `text` that break Title Case, empty when it keeps it. Only a
 * hyphenated word's first part is looked at ("Sign-ups"). Words that start
 * with a digit or a symbol ("7", "£779", "+4", "·") are left alone.
 */
export function titleCaseProblems(text: string): string[] {
  const words = text
    .trim()
    .split(/\s+/u)
    .map((word) => word.replace(EDGE_PUNCTUATION, ""))
    // "·" and "-" alone are separators, not words; a number still counts as
    // the last word ("Day 13 of 14" keeps "of" lower case).
    .filter((word) => /[\p{L}\p{N}]/u.test(word));

  const problems: string[] = [];
  words.forEach((word, index) => {
    const head = word.split("-")[0] ?? word;
    if (!/^\p{L}/u.test(head) || isCamelName(head)) return;
    const small = TITLE_CASE_SMALL_WORDS.has(head.toLowerCase());
    if (index > 0 && index < words.length - 1 && small) {
      if (!startsLowercase(head)) problems.push(word);
      return;
    }
    if (!startsUppercase(head)) problems.push(word);
  });
  return problems;
}

export function isTitleCase(text: string): boolean {
  return titleCaseProblems(text).length === 0;
}
