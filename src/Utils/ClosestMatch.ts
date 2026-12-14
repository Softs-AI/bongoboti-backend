import { Model } from "mongoose";

/** Words too common in names/slugs to say anything about a match. */
const STOP_WORDS = new Set([
  "the", "and", "for", "with", "of", "a", "an", "in", "to", "by",
  "ml", "gm", "g", "pcs", "pack",
]);

export const escapeRegex = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "k-secret-seoul1988-essence" → ["secret", "seoul1988", "essence"]. */
export const matchTokens = (text: string) => {
  const tokens = decodeSafe(text)
    .toLowerCase()
    .split(/[^a-z0-9ঀ-৿]+/)
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
  return [...new Set(tokens)].slice(0, 12);
};

const decodeSafe = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** Edit distance, with an early exit once it must exceed `max`. */
const withinDistance = (a: string, b: string, max: number) => {
  if (Math.abs(a.length - b.length) > max) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + cost);
      row.push(value);
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return false;
    previous = row;
  }
  return previous[b.length] <= max;
};

/** How well one word of the wanted slug is found in a candidate's words. */
const wordQuality = (token: string, haystack: string, words: string[]) => {
  if (haystack.includes(token)) return 1;
  // Typos: one slip in a 5+ letter word, two in an 8+ letter one.
  const allowed = token.length >= 8 ? 2 : token.length >= 5 ? 1 : 0;
  return allowed > 0 && words.some((word) => withinDistance(token, word, allowed))
    ? 0.85
    : 0;
};

/**
 * Closest document to a slug nobody has. Each word of the slug is looked
 * for in the candidates' slug and name (typos tolerated), and counts for
 * more the fewer candidates have it, so a rare word ("cosrx") outweighs a
 * common one ("korea"). Ties go to the slug closest in length. Null when
 * nothing shares a single word.
 *
 * `scanAll` checks every document (fine for brands and categories); without
 * it only documents sharing a word or its first letters are checked.
 */
export const findClosestBySlug = async <T extends { slug: string; name?: string }>(
  model: Model<any>,
  slug: string,
  options: {
    filter?: Record<string, unknown>;
    select?: string;
    scanAll?: boolean;
  } = {},
): Promise<(T & { _matched: number }) | null> => {
  const tokens = matchTokens(slug);
  if (!tokens.length) return null;

  const regexes = tokens.flatMap((token) => [
    new RegExp(escapeRegex(token), "i"),
    ...(token.length >= 5 ? [new RegExp(escapeRegex(token.slice(0, 4)), "i")] : []),
  ]);
  const candidates: any[] = await model
    .find({
      ...(options.filter ?? {}),
      ...(options.scanAll
        ? {}
        : { $or: regexes.flatMap((regex) => [{ slug: regex }, { name: regex }]) }),
    })
    .select(options.select ?? "slug name")
    .limit(options.scanAll ? 3000 : 400)
    .lean();
  if (!candidates.length) return null;

  const rows = candidates.map((candidate) => {
    const haystack = `${candidate.slug ?? ""} ${candidate.name ?? ""}`.toLowerCase();
    return { candidate, haystack, words: matchTokens(haystack) };
  });

  // quality[t][c], and how many candidates each word appears in.
  const quality = tokens.map((token) =>
    rows.map((row) => wordQuality(token, row.haystack, row.words)),
  );
  const weight = quality.map((column) => {
    const found = column.filter((value) => value > 0).length;
    return found ? 1 / found : 0;
  });

  const wanted = decodeSafe(slug).toLowerCase();
  let best: any = null;
  let bestScore = 0;
  let bestGap = Infinity;
  let bestMatched = 0;
  rows.forEach((row, rowIndex) => {
    let score = 0;
    let matched = 0;
    tokens.forEach((_, tokenIndex) => {
      const q = quality[tokenIndex][rowIndex];
      if (q > 0) matched += 1;
      score += weight[tokenIndex] * q;
    });
    // Favour candidates that are mostly made of the wanted words, so
    // "cosrxx-korea" prefers COSRX over a longer name containing "korea".
    score *= 0.5 + 0.5 * Math.min(1, matched / Math.max(1, row.words.length));
    const gap = Math.abs(String(row.candidate.slug ?? "").length - wanted.length);
    if (score > bestScore + 1e-9 || (Math.abs(score - bestScore) <= 1e-9 && gap < bestGap)) {
      best = row.candidate;
      bestScore = score;
      bestGap = gap;
      bestMatched = matched;
    }
  });
  return best && bestMatched > 0 ? { ...best, _matched: bestMatched } : null;
};
