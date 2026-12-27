import { GetObjectCommand } from "@aws-sdk/client-s3";
import ProductKnowledge from "../AdminModels/ProductKnowledgeModel";
import { S3_BUCKET } from "../Config";
import { s3Config } from "../Utils/AWSOptions";
import { Card, getProductDetails, ToolOutcome } from "../Utils/catalogueTools";

export const MAX_KNOWLEDGE_TEXT = 10_000;
export const MAX_KNOWLEDGE_PHOTOS = 12;
const MAX_NOTE = 200;
/** More would flood the chat. */
const MAX_SENT_PHOTOS = 4;
/** The AI gets more of the description than the website's chat does. */
const MAX_DETAILS = 3000;
export const KNOWLEDGE_FOLDER = "others/knowledge-";
const PAGE_PHOTO_KEY = /^products\/[\w.-]+$/;
/** Only what our own upload made, so no other file of the bucket can be sent to a customer. */
const PHOTO_KEY = /^others\/knowledge-[0-9a-f-]{36}\.(jpg|png)$/;

export interface Photo {
  key: string;
  note: string;
  /** The product's name, for the AI's memory. */
  product?: string;
}

/** What staff sent, checked. A string says what is wrong. */
export const readKnowledge = (body: any): { text: string; photos: Photo[] } | string => {
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const given: unknown[] = Array.isArray(body?.photos) ? body.photos : [];
  if (text.length > MAX_KNOWLEDGE_TEXT) return `The details can have at most ${MAX_KNOWLEDGE_TEXT} characters.`;
  if (given.length > MAX_KNOWLEDGE_PHOTOS) return `At most ${MAX_KNOWLEDGE_PHOTOS} photos for one product.`;
  const photos = given.map((p: any) => ({
    key: typeof p?.key === "string" ? p.key : "",
    note: typeof p?.note === "string" ? p.note.trim().slice(0, MAX_NOTE) : "",
  }));
  if (photos.some((p) => !PHOTO_KEY.test(p.key))) return "One of the photos was not uploaded here. Remove it and add it again.";
  return { text, photos };
};

/** The product's own details first, then what staff wrote. Found photos go into `photos` under the product's id. */
export const detailsWithKnowledge = async (
  slug: unknown,
  known: Map<string, Card>,
  photos: Map<string, Photo[]>,
): Promise<ToolOutcome> => {
  const outcome = await getProductDetails(slug, known, MAX_DETAILS);
  if (outcome.isError) return outcome;
  const details = JSON.parse(outcome.content);
  const card = known.get(details.id);
  const extra = card && (await ProductKnowledge.findOne({ product: card._id }).lean());
  // Without photos from staff, the pictures of the product page.
  const pagePhotos = card ? [card.mainImageUrl, ...(card.images ?? [])].filter((key) => PAGE_PHOTO_KEY.test(key)) : [];
  const found: Photo[] = (extra?.photos.length ? extra.photos : pagePhotos.map((key) => ({ key, note: "the whole saree as on its card, not a close-up" })))
    .map(({ key, note }) => ({ key, note, product: details.name }));
  if (found.length) photos.set(details.id, found);
  return {
    content: JSON.stringify({
      ...details,
      ...(extra?.text ? { more_from_our_team: extra.text } : {}),
      photos: found.map((p, i) => ({ number: i + 1, shows: p.note || "the product" })),
    }),
  };
};

/** Picks photos by the numbers that the details gave. */
export const pickPhotos = (productId: unknown, numbers: unknown, found: Map<string, Photo[]>): ToolOutcome & { photos?: Photo[] } => {
  const all = found.get(String(productId));
  if (!all) return { content: "No photos of this product are known here. Call get_product_details first; if it lists none, there are none.", isError: true };
  const wanted = Array.isArray(numbers) ? [...new Set(numbers.map(Number))] : [];
  const photos = wanted.map((n) => all[n - 1]).filter(Boolean).slice(0, MAX_SENT_PHOTOS);
  if (!photos.length) return { content: `Choose from the numbers 1 to ${all.length}.`, isError: true };
  return { content: `These are sent before your text: ${photos.map((p) => p.note || "the product").join("; ")}.`, photos };
};

/** Product pictures have no file ending, so the type comes from the storage. */
export const loadPhoto = async (key: string): Promise<{ data: Buffer; mimeType: string }> => {
  const { Body, ContentType } = await s3Config.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }));
  if (!Body) throw new Error("The photo is gone");
  const mimeType = key.endsWith(".png") ? "image/png" : key.endsWith(".jpg") ? "image/jpeg" : ContentType || "image/jpeg";
  return { data: Buffer.from(await Body.transformToByteArray()), mimeType };
};
