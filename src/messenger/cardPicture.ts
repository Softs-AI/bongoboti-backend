import type { RequestHandler } from "express";
import axios from "axios";
import path from "path";

/**
 * The picture on a Messenger card: the whole photo in a square, as large as it
 * fits. Meta crops a tall photo, so the sides are filled with the photo's own
 * blurred background, and its edges fade into it.
 */
const SIZE = 1000;
/** How far the photo's edges fade. */
const FADE = 60;
const ORDER_STRIP = { file: path.join(__dirname, "../../assets/messenger/order-strip.webp"), height: 130 };
/** Cards of the same products go out again and again. About 150 KB each. */
const MAX_KEPT = 60;
const kept = new Map<string, Buffer>();

const draw = async (photo: Buffer, order: boolean): Promise<Buffer> => {
  // Loaded here: if it cannot run on a server, the plain photo goes out.
  const { default: sharp } = await import("sharp");
  const { data, info } = await sharp(photo).rotate().resize(SIZE, SIZE, { fit: "inside" }).toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const edge = FADE / width;
  const fade = Buffer.from(`<svg width="${width}" height="${height}"><defs><linearGradient id="f"><stop offset="0" stop-opacity="0"/><stop offset="${edge}"/><stop offset="${1 - edge}"/><stop offset="1" stop-opacity="0"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#f)"/></svg>`);
  const [back, front] = await Promise.all([
    sharp(data).resize(SIZE, SIZE, { fit: "fill" }).blur(38).toBuffer(),
    // A photo that is square already has no sides to fade into.
    width < SIZE ? sharp(data).ensureAlpha().composite([{ input: fade, blend: "dest-in" }]).png().toBuffer() : data,
  ]);
  return sharp(back)
    .composite([
      { input: front, left: Math.round((SIZE - width) / 2), top: Math.round((SIZE - height) / 2) },
      ...(order ? [{ input: ORDER_STRIP.file, left: 0, top: SIZE - ORDER_STRIP.height }] : []),
    ])
    .jpeg({ quality: 88 })
    .toBuffer();
};

export const sendCardPicture: RequestHandler = async (req, res) => {
  // Only a product picture's own key, so nothing else can be fetched through here.
  const [, key, order] = /^(\d{10,16})(-order)?\.jpg$/.exec(req.params.file) ?? [];
  const base = (process.env.PRODUCT_IMAGE_BASE_URL || "").replace(/\/+$/, "");
  if (!key || !base) return res.sendStatus(404);
  const original = `${base}/products/${key}`;
  const name = `${key}${order ?? ""}`;
  try {
    let picture = kept.get(name);
    if (!picture) {
      const { data } = await axios.get(original, { responseType: "arraybuffer", timeout: 8000, maxContentLength: 15_000_000 });
      picture = await draw(Buffer.from(data), Boolean(order));
      if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value as string);
      kept.set(name, picture);
    }
    // A new photo gets a new key, so a picture never changes.
    return res.set("Cache-Control", "public, max-age=2592000").type("jpeg").send(picture);
  } catch (error: any) {
    console.error(`messenger: card picture not drawn (${error?.name ?? "Error"})`);
    return res.set("Cache-Control", "no-store").redirect(302, original);
  }
};
