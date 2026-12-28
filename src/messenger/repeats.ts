/** Whether a reply says again what the shop said a moment ago. Without a database. */

const LOOK_BACK = 6;
/** Short ones, such as "Ji, bolun", may come again. */
const MIN_WORDS = 6;
const ALIKE = 0.75;

const wordsOf = (text: string) =>
  new Set(text.toLowerCase().replace(/\[[^\]]*\]/g, " ").replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean));

/** The earlier message that this one repeats, or "". */
export const repeatedFrom = (text: string, history: { role: string; content: string }[]): string => {
  const now = wordsOf(text);
  if (now.size < MIN_WORDS) return "";
  const before = history.filter((m) => m.role === "assistant").slice(-LOOK_BACK).reverse();
  for (const { content } of before) {
    // The words of ours stand below a receipt, in the same message.
    const said = content.slice(content.lastIndexOf("━") + 1);
    const then = wordsOf(said);
    const shared = [...now].filter((word) => then.has(word)).length;
    if (shared / (now.size + then.size - shared) >= ALIKE) return said.trim();
  }
  return "";
};
