import type { RequestHandler } from "express";
import axios from "axios";
import path from "path";

/**
 * The picture on a Messenger card: the whole saree in the shop's own frame.
 * Meta crops a tall photo and gives no say over the card's colours, so the
 * picture is the one part that can be designed.
 */
const SIZE = 1000;
/** Where the frames leave their window. A little larger, so no gap shows. */
const PHOTO = { left: 136, top: 26, width: 728, height: 910 };
const FRAMES = path.join(__dirname, "../../assets/messenger");
/** Cards of the same products go out again and again. About 200 KB each. */
const MAX_KEPT = 60;
const kept = new Map<string, Buffer>();

const draw = async (photo: Buffer, order: boolean): Promise<Buffer> => {
  // Loaded here: if it cannot run on a server, only the frame is missing.
  const { default: sharp } = await import("sharp");
  return sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: "#7a1232" } })
    .composite([
      { input: await sharp(photo).rotate().resize(PHOTO.width, PHOTO.height, { fit: "cover", position: "top" }).toBuffer(), left: PHOTO.left, top: PHOTO.top },
      { input: path.join(FRAMES, order ? "card-order.webp" : "card-product.webp") },
    ])
    .jpeg({ quality: 86 })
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
