/**
 * Presentation options an admin can pick for a homepage offer section.
 *
 * The same three lists are mirrored in the storefront (`offerStyles.ts`) and in
 * the admin panel. They are stored as plain slugs rather than CSS so nothing an
 * admin types ever reaches a stylesheet: each side maps a known slug onto a
 * class it already ships, and an unknown slug simply falls back to no animation.
 */

/** Animation for an offer section's heading on the homepage. */
export const TITLE_ANIMATIONS = [
  "none",
  "fade-in",
  "slide-up",
  "zoom-in",
  "bounce",
  "pulse",
  "shine",
] as const;

/** Animation for the offer's chip in the navbar. */
export const NAVBAR_ANIMATIONS = [
  "none",
  "pulse",
  "bounce",
  "blink",
  "glow",
  "shine",
] as const;

/** Where the section's "See All" button sits on the homepage. */
export const SEE_ALL_POSITIONS = ["right", "bottom"] as const;

/** How the section's title and description are aligned on the homepage. */
export const CONTENT_ALIGNMENTS = ["left", "center"] as const;

/**
 * How many of an offer's products the homepage renders. An offer may hold any
 * number — the rest are reachable from its own `/offers/:slug` page.
 */
export const HOMEPAGE_OFFER_PRODUCT_LIMIT = 10;

export type TitleAnimation = (typeof TITLE_ANIMATIONS)[number];
export type NavbarAnimation = (typeof NAVBAR_ANIMATIONS)[number];
export type SeeAllPosition = (typeof SEE_ALL_POSITIONS)[number];
export type ContentAlignment = (typeof CONTENT_ALIGNMENTS)[number];
