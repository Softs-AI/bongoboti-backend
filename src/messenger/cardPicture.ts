import type { RequestHandler } from "express";
import axios from "axios";
import path from "path";
import type { Sharp } from "sharp";
import Product from "../Models/ProductsModel";

/**
 * The picture on a Messenger card: the whole photo in a square, as large as it
 * fits, with the product's name on a strip below. Meta crops a tall photo, so
 * the sides are filled with the photo's own blurred background, and its edges
 * fade into it.
 */
const SIZE = 1000;
/** How far the photo's edges fade. */
const FADE = 60;
const FONT = path.join(__dirname, "../../assets/fonts/Lora.ttf");
const NAME_WIDTH = 920;
/** Smaller than this is hard to read on a phone, so a longer name takes two lines. */
const NAME_SIZE = { largest: 56, smallest: 42 };
const STRIP_PADDING = 32;
/** Cards of the same products go out again and again. About 150 KB each. */
const MAX_KEPT = 60;
const kept = new Map<string, Buffer>();

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

type Layer = { input: Buffer; left: number; top: number };

/** The strip with its words, or nothing: a card is fine without it. */
const stripFor = async (sharp: (options: any) => Sharp, name: string, order: boolean): Promise<Layer[]> => {
  const write = async (text: string, size: number, color: string, spacing = 0, width?: number) => {
    const { data, info } = await sharp({
      text: {
        text: `<span foreground="${color}"${spacing ? ` letter_spacing="${spacing}"` : ""}>${escape(text)}</span>`,
        font: `Lora SemiBold ${size}`, fontfile: FONT, ...(width ? { width } : {}), align: "centre", rgba: true, dpi: 72,
      },
    }).png().toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  };
  /** On one line if it fits, so that the strip hides as little of the saree as possible. */
  const writeName = async () => {
    const color = "#fffafb";
    const line = await write(name, NAME_SIZE.largest, color);
    if (line.width <= NAME_WIDTH) return line;
    const size = Math.floor((NAME_SIZE.largest * NAME_WIDTH) / line.width);
    return size >= NAME_SIZE.smallest ? write(name, size, color) : write(name, 48, color, 0, NAME_WIDTH);
  };
  try {
    const lines = [
      ...(order ? [await write("YOUR ORDER", 34, "#e3bd74", 6000)] : []),
      // The font has Latin letters only.
      ...(name && !/[^\u0020-\u024f\u2010-\u2026]/.test(name) ? [await writeName()] : []),
    ];
    if (!lines.length) return [];
    const gap = 18;
    const height = lines.reduce((sum, l) => sum + l.height, 0) + gap * (lines.length - 1) + STRIP_PADDING * 2;
    const layers: Layer[] = [{
      input: Buffer.from(`<svg width="${SIZE}" height="${height}"><rect width="100%" height="100%" fill="#8a1538"/><rect width="100%" height="4" fill="#e3bd74"/></svg>`),
      left: 0,
      top: SIZE - height,
    }];
    let top = SIZE - height + STRIP_PADDING;
    for (const line of lines) {
      layers.push({ input: line.data, left: Math.round((SIZE - line.width) / 2), top });
      top += line.height + gap;
    }
    return layers;
  } catch (error: any) {
    console.error(`messenger: card name not written (${error?.name ?? "Error"})`);
    return [];
  }
};

const draw = async (photo: Buffer, name: string, order: boolean): Promise<Buffer> => {
  // Loaded here: if it cannot run on a server, the plain photo goes out.
  const { default: sharp } = await import("sharp");
  const { data, info } = await sharp(photo).rotate().resize(SIZE, SIZE, { fit: "inside" }).toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const edge = FADE / width;
  const fade = Buffer.from(`<svg width="${width}" height="${height}"><defs><linearGradient id="f"><stop offset="0" stop-opacity="0"/><stop offset="${edge}"/><stop offset="${1 - edge}"/><stop offset="1" stop-opacity="0"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#f)"/></svg>`);
  const [back, front, strip] = await Promise.all([
    sharp(data).resize(SIZE, SIZE, { fit: "fill" }).blur(38).toBuffer(),
    // A photo that is square already has no sides to fade into.
    width < SIZE ? sharp(data).ensureAlpha().composite([{ input: fade, blend: "dest-in" }]).png().toBuffer() : data,
    stripFor(sharp, name, order),
  ]);
  return sharp(back)
    .composite([{ input: front, left: Math.round((SIZE - width) / 2), top: Math.round((SIZE - height) / 2) }, ...strip])
    .jpeg({ quality: 88 })
    .toBuffer();
};

export const sendCardPicture: RequestHandler = async (req, res) => {
  // Only a product picture's own key, so nothing else can be fetched through here.
  const [, key, kind] = /^(\d{10,16})(-orders?)?\.jpg$/.exec(req.params.file) ?? [];
  const base = (process.env.PRODUCT_IMAGE_BASE_URL || "").replace(/\/+$/, "");
  if (!key || !base) return res.sendStatus(404);
  const original = `${base}/products/${key}`;
  try {
    // One name would be wrong on an order of several products.
    const product = kind === "-orders" ? null : await Product.findOne({ mainImageUrl: `products/${key}` }).select("name").lean();
    const name = (product?.name ?? "").trim();
    const id = `${key}${kind ?? ""} ${name}`;
    let picture = kept.get(id);
    if (!picture) {
      const { data } = await axios.get(original, { responseType: "arraybuffer", timeout: 8000, maxContentLength: 15_000_000 });
      picture = await draw(Buffer.from(data), name, Boolean(kind));
      if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value as string);
      kept.set(id, picture);
    }
    return res.set("Cache-Control", "public, max-age=86400").type("jpeg").send(picture);
  } catch (error: any) {
    console.error(`messenger: card picture not drawn (${error?.name ?? "Error"})`);
    return res.set("Cache-Control", "no-store").redirect(302, original);
  }
};
