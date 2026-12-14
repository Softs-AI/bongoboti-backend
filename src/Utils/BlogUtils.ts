import Users from "../Models/UserModels";

/* Shared helpers for the blog: slugs, reading time, what counts as public,
   and the public shape of an author. */

export const WORDS_PER_MINUTE = 200;
/** Extra reading time per inline image, in seconds (Medium's rule of thumb). */
const SECONDS_PER_IMAGE = 10;

export const slugify = (value: unknown) =>
  String(value ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9ঀ-৿]+/g, "-") // keeps Bangla letters
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);

export const stripHtml = (html: unknown) =>
  String(html ?? "")
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&[a-z]+;|&#\d+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Word count and reading time (minutes, at least 1) of a post body. */
export const computeBlogStats = (blog: {
  title?: string;
  brief?: string;
  descriptions?: { content?: string; image?: string }[];
  faqs?: { question?: string; answer?: string }[];
  keyTakeaways?: string[];
}) => {
  const text = [
    blog.brief,
    ...(blog.keyTakeaways ?? []),
    ...(blog.descriptions ?? []).map((section) => stripHtml(section?.content)),
    ...(blog.faqs ?? []).map((faq) => `${faq?.question ?? ""} ${faq?.answer ?? ""}`),
  ].join(" ");
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  const images = (blog.descriptions ?? []).filter((section) => section?.image).length;
  const minutes = wordCount / WORDS_PER_MINUTE + (images * SECONDS_PER_IMAGE) / 60;
  return { wordCount, readingTime: Math.max(1, Math.round(minutes)) };
};

/**
 * Mongo filter for posts the public may see: published (or saved before
 * status existed) and not scheduled for later.
 */
export const publicBlogFilter = (extra: Record<string, any> = {}) => ({
  $and: [
    { $or: [{ status: "published" }, { status: { $exists: false } }] },
    {
      $or: [
        { publishedAt: { $lte: new Date() } },
        { publishedAt: null },
        { publishedAt: { $exists: false } },
      ],
    },
    extra,
  ],
});

/** Fields of an author that are safe to show publicly. */
export const AUTHOR_PUBLIC_FIELDS =
  "name profilePicture authorSlug designation bio expertise credentials facebookUrl instagramUrl linkedInUrl twitterUrl youtubeUrl websiteUrl createdAt";

/**
 * Public author object. Keeps the old field names (`imageUrl`) that existing
 * clients (the blogs subdomain, the app) read.
 */
export const toPublicAuthor = (author: any) => {
  if (!author) return null;
  const a = typeof author.toObject === "function" ? author.toObject() : author;
  return {
    _id: a._id,
    name: a.name ?? "",
    slug: a.authorSlug || String(a._id ?? ""),
    imageUrl: a.profilePicture ?? "",
    designation: a.designation ?? "",
    bio: a.bio ?? "",
    expertise: a.expertise ?? [],
    credentials: a.credentials ?? "",
    facebookUrl: a.facebookUrl ?? "",
    instagramUrl: a.instagramUrl ?? "",
    linkedInUrl: a.linkedInUrl ?? "",
    twitterUrl: a.twitterUrl ?? "",
    youtubeUrl: a.youtubeUrl ?? "",
    websiteUrl: a.websiteUrl ?? "",
    createdAt: a.createdAt,
  };
};

/** A free author slug derived from the name ("rahim", "rahim-2", ...). */
export const uniqueAuthorSlug = async (name: string, excludeId?: any) => {
  const base = slugify(name) || "author";
  let candidate = base;
  for (let n = 2; n < 200; n += 1) {
    const taken = await Users.exists({
      authorSlug: candidate,
      ...(excludeId ? { _id: { $ne: excludeId } } : {}),
    });
    if (!taken) return candidate;
    candidate = `${base}-${n}`;
  }
  return `${base}-${Date.now()}`;
};

/** Normalise the tags input (array or comma-separated string). */
export const cleanTags = (value: unknown): string[] => {
  const list = Array.isArray(value) ? value : String(value ?? "").split(",");
  const seen = new Set<string>();
  const out: string[] = [];
  list.forEach((tag) => {
    const clean = String(tag ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  });
  return out.slice(0, 15);
};
