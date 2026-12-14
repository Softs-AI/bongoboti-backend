import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import mongoose from "mongoose";
import {
  GetBlogSerial,
  IncreaseBlogSerial,
} from "../Controllers/SettingsController";
import Blog from "../Models/BlogModel";
import Category from "../Models/CategoriesModel";
import Users from "../Models/UserModels";
import {
  cleanTags,
  computeBlogStats,
  slugify,
  uniqueAuthorSlug,
} from "../Utils/BlogUtils";
import { AddNewHistory } from "../Utils/HistoryUtils";

/* Admin blog API: list / read / create / update / delete posts, plus the
   author profiles shown on the storefront. */

const ADMIN_ROLES = ["super-admin", "admin", "biller", "content-manager"];
const PROFILE_EDITOR_ROLES = ["super-admin", "admin"];

const AUTHOR_ADMIN_FIELDS =
  "name email role profilePicture authorSlug designation bio expertise credentials facebookUrl instagramUrl linkedInUrl twitterUrl youtubeUrl websiteUrl createdAt";

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const str = (value: unknown, max = 5000) => String(value ?? "").trim().slice(0, max);

/** Only these fields can be written from the editor. */
const cleanBlogBody = (body: any) => {
  const out: any = {};
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);

  if (has("title")) out.title = str(body.title, 200);
  if (has("subtitle")) out.subtitle = str(body.subtitle, 300);
  if (has("slug")) out.slug = slugify(body.slug);
  if (has("brief")) out.brief = str(body.brief, 1000);
  if (has("category") && mongoose.isValidObjectId(body.category))
    out.category = body.category;
  if (has("tags")) out.tags = cleanTags(body.tags);
  if (has("image")) out.image = str(body.image, 500);
  if (has("imageAlt")) out.imageAlt = str(body.imageAlt, 300);
  if (has("metaTitle")) out.metaTitle = str(body.metaTitle, 200);
  if (has("metaDescription")) out.metaDescription = str(body.metaDescription, 400);
  if (has("keywords")) out.keywords = str(body.keywords, 1000);
  if (has("canonicalUrl")) out.canonicalUrl = str(body.canonicalUrl, 500);
  if (has("noIndex")) out.noIndex = Boolean(body.noIndex);
  if (has("isFeatured")) out.isFeatured = Boolean(body.isFeatured);

  if (has("descriptions"))
    out.descriptions = (Array.isArray(body.descriptions) ? body.descriptions : [])
      .map((section: any) => ({
        content: String(section?.content ?? ""),
        image: str(section?.image, 500),
        imageAlt: str(section?.imageAlt, 300),
        imageCaption: str(section?.imageCaption, 300),
      }))
      .filter((section: any) => section.content.trim() || section.image);

  if (has("faqs"))
    out.faqs = (Array.isArray(body.faqs) ? body.faqs : [])
      .map((faq: any) => ({
        question: str(faq?.question, 300),
        answer: str(faq?.answer, 3000),
      }))
      .filter((faq: any) => faq.question && faq.answer)
      .slice(0, 20);

  if (has("keyTakeaways"))
    out.keyTakeaways = (Array.isArray(body.keyTakeaways) ? body.keyTakeaways : [])
      .map((point: any) => str(point, 300))
      .filter(Boolean)
      .slice(0, 8);

  if (has("relatedProducts"))
    out.relatedProducts = (Array.isArray(body.relatedProducts) ? body.relatedProducts : [])
      .map((p: any) => (typeof p === "object" ? p?._id : p))
      .filter((id: any) => mongoose.isValidObjectId(id))
      .slice(0, 12);

  if (has("status"))
    out.status = body.status === "draft" ? "draft" : "published";

  if (has("publishedAt")) {
    const date = body.publishedAt ? new Date(body.publishedAt) : null;
    out.publishedAt = date && !isNaN(date.getTime()) ? date : null;
  }

  return out;
};

/** Fields that change what the reader sees (moves contentUpdatedAt). */
const CONTENT_FIELDS = [
  "title",
  "subtitle",
  "brief",
  "image",
  "descriptions",
  "faqs",
  "keyTakeaways",
  "relatedProducts",
];

const slugTaken = async (slug: string, excludeMongoId?: any) =>
  Blog.exists({
    $or: [{ slug }, { previousSlugs: slug }],
    ...(excludeMongoId ? { _id: { $ne: excludeMongoId } } : {}),
  });

/** A valid admin user to credit as author / reviewer, or null. */
const adminUserId = async (id: any) => {
  if (!id || !mongoose.isValidObjectId(id)) return null;
  const user = await Users.findOne({ _id: id, role: { $in: ADMIN_ROLES } }).select("_id");
  return user?._id ?? null;
};

/* ------------------------------------------------------------------ list */

export const adminGetAllBBlogs: RequestHandler = async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const size = Math.min(100, Math.max(1, Number(req.query.size) || 10));
  const { status, search, category, author } = req.query as Record<string, string>;

  try {
    const now = new Date();
    const filter: any = {};
    if (status === "draft") filter.status = "draft";
    if (status === "scheduled") {
      filter.status = { $ne: "draft" };
      filter.publishedAt = { $gt: now };
    }
    if (status === "published") {
      filter.status = { $ne: "draft" };
      filter.$or = [
        { publishedAt: { $lte: now } },
        { publishedAt: null },
        { publishedAt: { $exists: false } },
      ];
    }
    if (status === "featured") filter.isFeatured = true;
    if (category && mongoose.isValidObjectId(category)) filter.category = category;
    if (author && mongoose.isValidObjectId(author)) filter.authorDetails = author;
    if (search && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), "i");
      filter.$and = [
        { $or: [{ title: rx }, { slug: rx }, { id: rx }, { tags: rx }] },
      ];
    }

    const [blogs, totalCount, statusCounts] = await Promise.all([
      Blog.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * size)
        .limit(size)
        .populate({ path: "authorDetails", select: "name profilePicture authorSlug" })
        .populate({ path: "category", select: "name slug" })
        .select("-descriptions -faqs")
        .lean(),
      Blog.countDocuments(filter),
      Blog.aggregate([
        {
          $group: {
            _id: null,
            all: { $sum: 1 },
            draft: { $sum: { $cond: [{ $eq: ["$status", "draft"] }, 1, 0] } },
            scheduled: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $ne: ["$status", "draft"] },
                      { $gt: [{ $ifNull: ["$publishedAt", null] }, now] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            featured: { $sum: { $cond: ["$isFeatured", 1, 0] } },
            views: { $sum: { $ifNull: ["$views", 0] } },
          },
        },
      ]),
    ]);

    const counts = statusCounts?.[0] ?? { all: 0, draft: 0, scheduled: 0, featured: 0, views: 0 };
    res.status(200).json({
      message: "Blogs retrieved successfully",
      results: blogs.map((blog: any) => ({
        ...blog,
        status: blog.status ?? "published",
        publishedAt: blog.publishedAt ?? blog.createdAt,
      })),
      status: true,
      totalCount,
      counts: {
        all: counts.all,
        draft: counts.draft,
        scheduled: counts.scheduled,
        published: counts.all - counts.draft - counts.scheduled,
        featured: counts.featured,
        views: counts.views,
      },
    });
  } catch (error: any) {
    res.status(500).json({ message: "Failed to get blogs", error: error.message });
  }
};

/* ------------------------------------------------------------------ read */

export const getAdminSingleBlogDetails: RequestHandler = async (req, res) => {
  const { blogId } = req.params;
  try {
    const blogDetails: any = await Blog.findOne({ id: blogId })
      .populate({ path: "relatedProducts", select: "id name slug mainImageUrl price discountPrice brand size" })
      .populate({ path: "authorDetails", select: "name profilePicture authorSlug designation" })
      .populate({ path: "reviewedBy", select: "name profilePicture authorSlug designation" })
      .lean();

    if (!blogDetails) {
      return res.status(404).json({ success: false, message: "Blog Not Found" });
    }
    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Blog details retrieved",
      result: {
        ...blogDetails,
        status: blogDetails.status ?? "published",
        publishedAt: blogDetails.publishedAt ?? blogDetails.createdAt,
      },
    });
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

/* ---------------------------------------------------------------- create */

export const addNewBlog: RequestHandler = async (req, res) => {
  const { tokenPayload, user } = req.body;
  try {
    const data = cleanBlogBody(req.body);
    if (!data.title || !data.brief || !data.image || !data.category) {
      return res.status(400).json({
        status: false,
        message: "Title, summary, cover image and category are required",
      });
    }
    data.slug = data.slug || slugify(data.title);
    if (!data.slug) {
      return res.status(400).json({ status: false, message: "A valid URL slug is required" });
    }
    if (await slugTaken(data.slug)) {
      return res.status(409).json({
        status: false,
        message: `The URL "${data.slug}" is already used by another post`,
      });
    }
    const categoryOk = await Category.exists({ _id: data.category, categoryType: "blog" });
    if (!categoryOk) {
      return res.status(400).json({ status: false, message: "Pick a blog category" });
    }

    const authorId = (await adminUserId(req.body.authorDetails)) ?? tokenPayload?._id;
    const reviewerId = await adminUserId(req.body.reviewedBy);
    const status = data.status ?? "published";
    const now = new Date();

    const serial = await GetBlogSerial();
    const id = `BLG-BLOG-${serial}`;
    if (await Blog.exists({ id })) {
      return res.status(400).json({ message: "Blog is already in list with this id" });
    }

    const newBlog = new Blog({
      ...data,
      ...computeBlogStats(data),
      id,
      status,
      publishedAt: status === "published" ? data.publishedAt ?? now : data.publishedAt ?? null,
      contentUpdatedAt: now,
      authorDetails: authorId,
      reviewedBy: reviewerId,
      created_by: user?.name ?? "Bongoboti",
    });
    await newBlog.save();
    await IncreaseBlogSerial();

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Add Blog",
      descriptions: `<strong>${data.title}</strong> (${id}) created as <strong>${status}</strong>`,
    });

    res.status(201).json({ message: "Blog added successfully", result: newBlog, status: true });
  } catch (error: any) {
    res.status(500).json({ message: "Failed to add blog", error: error.message });
  }
};

/* ---------------------------------------------------------------- update */

export const adminUpdateSingleBlog: RequestHandler = async (req, res) => {
  const { blogId } = req.params;
  const { tokenPayload } = req.body;
  try {
    const before: any = await Blog.findOne({ id: blogId }).lean();
    if (!before) {
      return res.status(404).json({ success: false, message: "No blog found with the provided Blog ID" });
    }

    const data = cleanBlogBody(req.body);
    const $set: any = { ...data };
    const update: any = { $set };

    // Slug change: keep the old one so links still resolve.
    if (data.slug !== undefined) {
      if (!data.slug) {
        return res.status(400).json({ success: false, message: "A valid URL slug is required" });
      }
      if (data.slug !== before.slug) {
        if (await slugTaken(data.slug, before._id)) {
          return res.status(409).json({
            success: false,
            message: `The URL "${data.slug}" is already used by another post`,
          });
        }
        update.$addToSet = { previousSlugs: before.slug };
        update.$pull = { previousSlugs: data.slug };
      }
    }
    // $addToSet and $pull on the same field conflict: apply the pull first.
    if (update.$pull) {
      await Blog.updateOne({ _id: before._id }, { $pull: update.$pull });
      delete update.$pull;
    }

    if (data.category) {
      const ok = await Category.exists({ _id: data.category, categoryType: "blog" });
      if (!ok) return res.status(400).json({ success: false, message: "Pick a blog category" });
    }

    if (Object.prototype.hasOwnProperty.call(req.body, "authorDetails")) {
      const authorId = await adminUserId(req.body.authorDetails);
      if (authorId) $set.authorDetails = authorId;
    }
    if (Object.prototype.hasOwnProperty.call(req.body, "reviewedBy")) {
      $set.reviewedBy = await adminUserId(req.body.reviewedBy);
    }

    // Publishing for the first time with no date: now.
    const nextStatus = data.status ?? before.status ?? "published";
    const nextPublishedAt =
      data.publishedAt !== undefined ? data.publishedAt : before.publishedAt;
    if (nextStatus === "published" && !nextPublishedAt) {
      $set.publishedAt =
        before.status === "draft" ? new Date() : before.publishedAt ?? before.createdAt;
    }

    const contentChanged = CONTENT_FIELDS.some(
      (field) =>
        data[field] !== undefined &&
        JSON.stringify(data[field]) !== JSON.stringify(before[field] ?? (Array.isArray(data[field]) ? [] : "")),
    );
    if (contentChanged || !before.contentUpdatedAt) $set.contentUpdatedAt = new Date();
    Object.assign($set, computeBlogStats({ ...before, ...data }));

    const updated = await Blog.findOneAndUpdate({ _id: before._id }, update, { new: true });

    const changed = Object.keys(data).filter(
      (key) => JSON.stringify(data[key]) !== JSON.stringify(before[key]),
    );
    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Update Blog",
      descriptions: `<strong>${updated?.title}</strong> (${blogId}) updated${
        changed.length ? `: ${changed.join(", ")}` : ""
      }`,
    });

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Blog updated successfully",
      result: updated,
    });
  } catch (error: any) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error: error?.message });
  }
};

/* ---------------------------------------------------------------- delete */

export const adminDeleteBlog: RequestHandler = async (req, res) => {
  const { blogId } = req.params;
  const { tokenPayload } = req.body;
  try {
    const blog = await Blog.findOne({ id: blogId });
    if (!blog) return res.status(404).json({ message: "Blog not found" });
    await blog.remove();
    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Delete Blog",
      descriptions: `<strong>${blog.title}</strong> (${blogId}, /blogs/${blog.slug}) deleted`,
    });
    res.status(200).json({ status: true, message: "Blog deleted successfully" });
  } catch (error: any) {
    res.status(500).json({ message: "Failed to delete Blog", error: error.message });
  }
};

/* ------------------------------------------------------------ slug check */

export const adminCheckBlogSlug: RequestHandler = async (req, res) => {
  const slug = slugify(req.query.slug);
  const exclude = String(req.query.excludeId ?? "");
  try {
    const current = exclude ? await Blog.findOne({ id: exclude }).select("_id") : null;
    const taken = slug ? await slugTaken(slug, current?._id) : false;
    res.status(200).json({ status: true, slug, available: Boolean(slug) && !taken });
  } catch (error: any) {
    res.status(500).json({ status: false, message: error.message });
  }
};

/* --------------------------------------------------------------- authors */

/** Admin users who can be credited as author / reviewer, with post counts. */
export const adminGetBlogAuthors: RequestHandler = async (_req, res) => {
  try {
    const [users, counts] = await Promise.all([
      Users.find({ role: { $in: ADMIN_ROLES } })
        .select(AUTHOR_ADMIN_FIELDS)
        .sort({ name: 1 })
        .lean(),
      Blog.aggregate([{ $group: { _id: "$authorDetails", count: { $sum: 1 } } }]),
    ]);
    const countOf = new Map(counts.map((c: any) => [String(c._id), c.count]));
    res.status(200).json({
      status: true,
      results: users.map((u: any) => {
        const missing = [
          !u.profilePicture && "photo",
          !u.designation && "job title",
          !(u.bio && u.bio.length >= 80) && "bio (80+ characters)",
          !(u.expertise ?? []).length && "expertise",
        ].filter(Boolean);
        return {
          ...u,
          postCount: countOf.get(String(u._id)) ?? 0,
          profileComplete: missing.length === 0,
          missing,
        };
      }),
    });
  } catch (error: any) {
    res.status(500).json({ status: false, message: error.message });
  }
};

/** Edit an author profile: your own, or anyone's for super-admin / admin. */
export const adminUpdateBlogAuthor: RequestHandler = async (req, res) => {
  const { userId } = req.params;
  const editor = req.body.user;
  try {
    if (!mongoose.isValidObjectId(userId)) {
      return res.status(404).json({ status: false, message: "Author not found" });
    }
    const isSelf = String(editor?._id) === String(userId);
    if (!isSelf && !PROFILE_EDITOR_ROLES.includes(editor?.role)) {
      return res.status(403).json({
        status: false,
        message: "You can only edit your own author profile",
      });
    }
    const target: any = await Users.findOne({ _id: userId, role: { $in: ADMIN_ROLES } });
    if (!target) return res.status(404).json({ status: false, message: "Author not found" });

    const body = req.body ?? {};
    const url = (value: unknown) => {
      const v = str(value, 300);
      if (!v) return "";
      return /^https?:\/\//i.test(v) ? v : `https://${v}`;
    };

    const $set: any = {
      designation: str(body.designation, 120),
      bio: str(body.bio, 1500),
      credentials: str(body.credentials, 300),
      expertise: cleanTags(body.expertise).slice(0, 10),
      facebookUrl: url(body.facebookUrl),
      instagramUrl: url(body.instagramUrl),
      linkedInUrl: url(body.linkedInUrl),
      twitterUrl: url(body.twitterUrl),
      youtubeUrl: url(body.youtubeUrl),
      websiteUrl: url(body.websiteUrl),
    };
    if (body.profilePicture !== undefined) $set.profilePicture = str(body.profilePicture, 500);

    const wantedSlug = slugify(body.authorSlug);
    if (wantedSlug) {
      const taken = await Users.exists({ authorSlug: wantedSlug, _id: { $ne: target._id } });
      if (taken) {
        return res.status(409).json({
          status: false,
          message: `The profile URL "${wantedSlug}" is already used`,
        });
      }
      $set.authorSlug = wantedSlug;
    } else if (!target.authorSlug) {
      $set.authorSlug = await uniqueAuthorSlug(target.name, target._id);
    }

    const updated = await Users.findByIdAndUpdate(target._id, { $set }, { new: true })
      .select(AUTHOR_ADMIN_FIELDS)
      .lean();

    await AddNewHistory({
      userId: editor?._id,
      title: "Update Author Profile",
      descriptions: `Author profile of <strong>${target.name}</strong> updated`,
    });

    res.status(200).json({ status: true, message: "Author profile saved", result: updated });
  } catch (error: any) {
    res.status(500).json({ status: false, message: error.message });
  }
};
