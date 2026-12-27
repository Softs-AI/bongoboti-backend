import { PutObjectCommand } from "@aws-sdk/client-s3";
import { randomUUID } from "crypto";
import { RequestHandler } from "express";
import mongoose from "mongoose";
import ProductKnowledge from "../AdminModels/ProductKnowledgeModel";
import { S3_BUCKET } from "../Config";
import { mimeTypeOf } from "../messenger/files";
import { KNOWLEDGE_FOLDER, readKnowledge } from "../messenger/knowledge";
import Product from "../Models/ProductsModel";
import { s3Config } from "../Utils/AWSOptions";
import { AddNewHistory } from "../Utils/HistoryUtils";

/** The AI repeats this to customers, so not every inbox role may write it. */
const KNOWLEDGE_ROLES = ["super-admin", "admin"];
const PRODUCT_FIELDS = "id name slug price discountPrice mainImageUrl isAvailable details productDescription";
const EXTENSIONS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png" };

const fail = (res: any, status: number, message: string) => res.status(status).json({ success: false, message });

const failed = (res: any, what: string, error: any) => {
  console.error(`product knowledge: ${what} failed (${error?.name ?? "Error"})`);
  return fail(res, 500, "Something went wrong. Please try again.");
};

export const knowledgeRolesOnly: RequestHandler = (req, res, next) =>
  KNOWLEDGE_ROLES.includes(req.body?.user?.role) ? next() : fail(res, 403, "Your role cannot change what the AI knows.");

export const validProductId: RequestHandler = (req, res, next) =>
  mongoose.isValidObjectId(req.params.productId) ? next() : fail(res, 404, "Product not found");

export const listKnowledge: RequestHandler = async (_req, res) => {
  try {
    const saved = await ProductKnowledge.find()
      .sort({ updatedAt: -1 })
      .populate({ path: "product", model: Product, select: "id name mainImageUrl isAvailable" })
      .lean();
    return res.json({
      success: true,
      results: saved
        // A deleted product leaves its knowledge behind.
        .filter((k) => k.product)
        .map(({ product, text, photos, updatedAt }) => ({ product, text: text.slice(0, 160), photos: photos.length, updatedAt })),
    });
  } catch (error) {
    return failed(res, "list", error);
  }
};

export const getKnowledge: RequestHandler = async (req, res) => {
  try {
    const { productId } = req.params;
    const [product, saved] = await Promise.all([
      Product.findById(productId).select(PRODUCT_FIELDS).lean(),
      ProductKnowledge.findOne({ product: productId }).lean(),
    ]);
    if (!product) return fail(res, 404, "Product not found");
    return res.json({ success: true, product, text: saved?.text ?? "", photos: saved?.photos ?? [] });
  } catch (error) {
    return failed(res, "read", error);
  }
};

export const saveKnowledge: RequestHandler = async (req, res) => {
  try {
    const { productId } = req.params;
    const knowledge = readKnowledge(req.body);
    if (typeof knowledge === "string") return fail(res, 400, knowledge);
    const product: any = await Product.findById(productId).select("name").lean();
    if (!product) return fail(res, 404, "Product not found");
    const userId = req.body.user._id;
    if (!knowledge.text && !knowledge.photos.length) await ProductKnowledge.deleteOne({ product: productId });
    else await ProductKnowledge.updateOne({ product: productId }, { $set: { ...knowledge, updatedBy: userId } }, { upsert: true });
    await AddNewHistory({
      userId: String(userId),
      title: "Product knowledge",
      descriptions: `${product.name}: ${knowledge.text.length} characters, ${knowledge.photos.length} photos`,
    });
    return res.json({ success: true, ...knowledge });
  } catch (error) {
    return failed(res, "save", error);
  }
};

/** The photo is the whole body. It counts only once it is saved with a product. */
export const uploadKnowledgePhoto: RequestHandler = async (req, res) => {
  try {
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const mimeType = mimeTypeOf(data);
    if (!EXTENSIONS[mimeType]) return fail(res, 400, "Only JPG and PNG photos can be added.");
    const Key = `${KNOWLEDGE_FOLDER}${randomUUID()}.${EXTENSIONS[mimeType]}`;
    await s3Config.send(new PutObjectCommand({ Bucket: S3_BUCKET, Key, Body: data, ContentType: mimeType }));
    return res.json({ success: true, key: Key });
  } catch (error) {
    return failed(res, "upload", error);
  }
};
