import { RequestHandler } from "express";
import mongoose from "mongoose";
import Blog from "../Models/BlogModel";
import Category from "../Models/CategoriesModel";
import Users from "../Models/UserModels";
import {
  AUTHOR_PUBLIC_FIELDS,
  publicBlogFilter,
  toPublicAuthor,
} from "../Utils/BlogUtils";

/* Public blog API. Only published posts whose publish time has passed are
   ever returned (see publicBlogFilter). */

const LIST_FIELDS =
  "id slug title subtitle brief image imageAlt category tags authorDetails publishedAt createdAt updatedAt contentUpdatedAt readingTime wordCount isFeatured views noIndex";

const RELATED_PRODUCT_FIELDS =
  "id name slug mainImageUrl mainImageAlt price discountPrice brand size isAvailable isPreOrder availableQuantity rating reviewCount";

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Shape a list/detail post for the public: author trimmed, dates filled. */
const shapePost = (post: any) => {
  if (!post) return post;
  const p = typeof post.toObject === "function" ? post.toObject() : post;
  return {
    ...p,
    publishedAt: p.publishedAt ?? p.createdAt,
    contentUpdatedAt: p.contentUpdatedAt ?? p.updatedAt,
    readingTime: p.readingTime || 1,
    authorDetails: toPublicAuthor(p.authorDetails),
    ...(p.reviewedBy !== undefined
      ? { reviewedBy: toPublicAuthor(p.reviewedBy) }
      : {}),
  };
};

const resolveAuthor = async (idOrSlug: string) => {
  if (!idOrSlug) return null;
  const bySlug = await Users.findOne({ authorSlug: idOrSlug }).select(AUTHOR_PUBLIC_FIELDS);
  if (bySlug) return bySlug;
  if (mongoose.isValidObjectId(idOrSlug))
    return Users.findById(idOrSlug).select(AUTHOR_PUBLIC_FIELDS);
  return null;
};

/** GET /blogs/get-all?page&size&category&tag&author&q&featured */
export const getAllBlogs: RequestHandler = async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const size = Math.min(2000, Math.max(1, Number(req.query.size) || 15));
  const { category, tag, author, q, featured } = req.query as Record<string, string>;

  try {
    const extra: any = {};

    if (category) {
      const categoryDoc = await Category.findOne({
        categoryType: "blog",
        slug: String(category),
      }).select("_id");
      // Unknown category: an empty list, not an error page.
      if (!categoryDoc) {
        return res.status(200).json({
          message: "Blogs retrieved successfully",
          results: [],
          count: 0,
          page,
          totalPages: 0,
          status: true,
        });
      }
      extra.category = categoryDoc._id;
    }

    if (tag) extra.tags = new RegExp(`^${escapeRegex(String(tag))}$`, "i");

    if (author) {
      const authorDoc = await resolveAuthor(String(author));
      extra.authorDetails = authorDoc?._id ?? null;
    }

    if (featured === "true") extra.isFeatured = true;

    if (q && String(q).trim()) {
      const rx = new RegExp(escapeRegex(String(q).trim()), "i");
      extra.$or = [{ title: rx }, { brief: rx }, { tags: rx }, { keywords: rx }];
    }

    const filter = publicBlogFilter(extra);
    const [blogs, count] = await Promise.all([
      Blog.find(filter)
        .sort({ publishedAt: -1, createdAt: -1 })
        .skip((page - 1) * size)
        .limit(size)
        .select(LIST_FIELDS)
        .populate({ path: "authorDetails", select: AUTHOR_PUBLIC_FIELDS })
        .populate({ path: "category", select: "name slug" })
        .lean(),
      Blog.countDocuments(filter),
    ]);

    return res.status(200).json({
      message: "Blogs retrieved successfully",
      results: blogs.map(shapePost),
      count,
      page,
      size,
      totalPages: Math.ceil(count / size),
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

/** GET /blogs/single/:id (slug; old slugs resolve with `redirectSlug`). */
export const getBlogDetails: RequestHandler = async (req, res) => {
  const slug = String(req.params.id ?? "").trim();
  try {
    let blog: any = await Blog.findOne(publicBlogFilter({ slug }))
      .populate({ path: "authorDetails", select: AUTHOR_PUBLIC_FIELDS })
      .populate({ path: "reviewedBy", select: AUTHOR_PUBLIC_FIELDS })
      .populate({ path: "category", select: "name slug" })
      .populate({ path: "relatedProducts", select: RELATED_PRODUCT_FIELDS })
      .lean();

    let redirectSlug: string | null = null;
    if (!blog) {
      const moved: any = await Blog.findOne(
        publicBlogFilter({ previousSlugs: slug }),
      )
        .select("slug")
        .lean();
      if (moved) {
        redirectSlug = moved.slug;
        blog = await Blog.findOne({ _id: moved._id })
          .populate({ path: "authorDetails", select: AUTHOR_PUBLIC_FIELDS })
          .populate({ path: "reviewedBy", select: AUTHOR_PUBLIC_FIELDS })
          .populate({ path: "category", select: "name slug" })
          .populate({ path: "relatedProducts", select: RELATED_PRODUCT_FIELDS })
          .lean();
      }
    }

    if (!blog) {
      return res.status(404).json({ message: "Blog not found", status: false });
    }

    // Related: same tags or category first, then the latest posts.
    const relatedFilter = publicBlogFilter({
      _id: { $ne: blog._id },
      $or: [
        ...(blog.category?._id ? [{ category: blog.category._id }] : []),
        ...(blog.tags?.length ? [{ tags: { $in: blog.tags } }] : []),
      ],
    });
    let relatedBlogs: any[] = blog.category?._id || blog.tags?.length
      ? await Blog.find(relatedFilter)
          .sort({ publishedAt: -1, createdAt: -1 })
          .limit(6)
          .select(LIST_FIELDS)
          .populate({ path: "authorDetails", select: AUTHOR_PUBLIC_FIELDS })
          .populate({ path: "category", select: "name slug" })
          .lean()
      : [];
    if (relatedBlogs.length < 3) {
      const more = await Blog.find(
        publicBlogFilter({
          _id: { $nin: [blog._id, ...relatedBlogs.map((b) => b._id)] },
        }),
      )
        .sort({ publishedAt: -1, createdAt: -1 })
        .limit(3 - relatedBlogs.length)
        .select(LIST_FIELDS)
        .populate({ path: "authorDetails", select: AUTHOR_PUBLIC_FIELDS })
        .populate({ path: "category", select: "name slug" })
        .lean();
      relatedBlogs = [...relatedBlogs, ...more];
    }

    // Only products that still exist.
    blog.relatedProducts = (blog.relatedProducts ?? []).filter(Boolean);

    return res.status(200).json({
      message: "Blog details retrieved successfully",
      result: shapePost(blog),
      relatedBlogs: relatedBlogs.map(shapePost),
      redirectSlug,
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

/** GET /blogs/get-blogs-by-author/:authorId (author slug or id) ?page&size */
export const getBlogsByAuthor: RequestHandler = async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const size = Math.min(60, Math.max(1, Number(req.query.size) || 12));
  try {
    const author = await resolveAuthor(String(req.params.authorId ?? ""));
    if (!author) {
      return res.status(404).json({ message: "Author not found", status: false });
    }

    const filter = publicBlogFilter({ authorDetails: author._id });
    const [blogs, totalCount, reviewedCount, totalViews] = await Promise.all([
      Blog.find(filter)
        .sort({ publishedAt: -1, createdAt: -1 })
        .skip((page - 1) * size)
        .limit(size)
        .select(LIST_FIELDS)
        .populate({ path: "category", select: "name slug" })
        .lean(),
      Blog.countDocuments(filter),
      Blog.countDocuments(publicBlogFilter({ reviewedBy: author._id })),
      Blog.aggregate([
        { $match: filter },
        { $group: { _id: null, views: { $sum: "$views" } } },
      ]),
    ]);

    const publicAuthor = toPublicAuthor(author);
    return res.status(200).json({
      message: "Blogs retrieved successfully",
      author: publicAuthor,
      results: blogs.map((blog: any) =>
        shapePost({ ...blog, authorDetails: author }),
      ),
      status: true,
      totalCount,
      reviewedCount,
      totalViews: totalViews?.[0]?.views ?? 0,
      page,
      totalPages: Math.ceil(totalCount / size),
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

/** GET /blogs/get-blog-categories — blog categories with published counts. */
export const getBlogCategories: RequestHandler = async (_req, res) => {
  try {
    const [categories, counts] = await Promise.all([
      Category.find({ categoryType: "blog" })
        .select("id name slug imageUrl brief metaTitle metaDescription updatedAt")
        .sort({ name: 1 })
        .lean(),
      Blog.aggregate([
        { $match: publicBlogFilter() },
        { $group: { _id: "$category", count: { $sum: 1 } } },
      ]),
    ]);
    const countOf = new Map(counts.map((c: any) => [String(c._id), c.count]));
    return res.status(200).json({
      message: "Blog categories retrieved successfully",
      results: categories.map((c: any) => ({
        ...c,
        count: countOf.get(String(c._id)) ?? 0,
      })),
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

/** GET /blogs/tags — most used tags on published posts. */
export const getBlogTags: RequestHandler = async (_req, res) => {
  try {
    const tags = await Blog.aggregate([
      { $match: publicBlogFilter() },
      { $unwind: "$tags" },
      { $group: { _id: { $toLower: "$tags" }, name: { $first: "$tags" }, count: { $sum: 1 } } },
      { $sort: { count: -1, name: 1 } },
      { $limit: 40 },
    ]);
    return res.status(200).json({
      status: true,
      results: tags.map((t: any) => ({ name: t.name, count: t.count })),
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

/** GET /blogs/authors — authors with at least one published post. */
export const getBlogAuthors: RequestHandler = async (_req, res) => {
  try {
    const counts = await Blog.aggregate([
      { $match: publicBlogFilter() },
      {
        $group: {
          _id: "$authorDetails",
          count: { $sum: 1 },
          lastPublished: { $max: { $ifNull: ["$publishedAt", "$createdAt"] } },
        },
      },
    ]);
    const authors = await Users.find({
      _id: { $in: counts.map((c: any) => c._id) },
    })
      .select(AUTHOR_PUBLIC_FIELDS)
      .lean();
    const byId = new Map<string, any>(counts.map((c: any) => [String(c._id), c]));
    return res.status(200).json({
      status: true,
      results: authors.map((author: any) => ({
        ...toPublicAuthor(author),
        postCount: byId.get(String(author._id))?.count ?? 0,
        lastPublished: byId.get(String(author._id))?.lastPublished ?? null,
      })),
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

/** POST /blogs/view/:slug — count a read. Does not touch updatedAt. */
export const countBlogView: RequestHandler = async (req, res) => {
  try {
    await Blog.updateOne(
      publicBlogFilter({ slug: String(req.params.slug ?? "") }),
      { $inc: { views: 1 } },
      { timestamps: false },
    );
    return res.status(204).end();
  } catch {
    return res.status(204).end();
  }
};
