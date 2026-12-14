/**
 * Per-review slugs, of the form `<product-slug>-review-<n>`.
 *
 * The number is per product and starts at 1, so the third review of
 * `cosrx-snail-mucin-essence` is `cosrx-snail-mucin-essence-review-3`. It is
 * derived from the slugs already issued for that product rather than from a
 * review count, because deleting a review must not hand its number to the next
 * one — that would point old links at different content.
 */

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Matches every slug issued for one product, for the "highest so far" lookup. */
export const reviewSlugPattern = (productSlug: string) =>
  new RegExp(`^${escapeRegex(productSlug)}-review-\\d+$`);

export const buildReviewSlug = (productSlug: string, index: number) =>
  `${productSlug}-review-${index}`;

/**
 * The number inside a slug, or null when it does not belong to this product.
 * Leading zeros and stray suffixes are rejected rather than coerced, so a
 * hand-edited slug cannot quietly shift the sequence.
 */
export const parseReviewIndex = (
  slug: unknown,
  productSlug: string,
): number | null => {
  if (typeof slug !== "string") return null;
  const match = slug.match(
    new RegExp(`^${escapeRegex(productSlug)}-review-([1-9]\\d*)$`),
  );
  return match ? Number(match[1]) : null;
};

/** One past the highest number already issued for this product. */
export const nextReviewIndex = (
  existingSlugs: unknown[],
  productSlug: string,
) => {
  const highest = existingSlugs.reduce<number>((max, slug) => {
    const index = parseReviewIndex(slug, productSlug);
    return index && index > max ? index : max;
  }, 0);

  return highest + 1;
};
