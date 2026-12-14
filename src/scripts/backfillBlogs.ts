/**
 * Backfill the new blog fields on existing posts and authors.
 *
 *   npx ts-node --transpile-only src/scripts/backfillBlogs.ts          # dry run
 *   npx ts-node --transpile-only src/scripts/backfillBlogs.ts --apply  # write
 *
 * Posts: status (published), publishedAt (= createdAt), contentUpdatedAt
 * (= updatedAt), wordCount, readingTime, views. Authors of posts: authorSlug.
 * Only fills missing values; never changes content. With --apply, every
 * document is written to seo-audit/blog-backfill-backup-*.ndjson first.
 */
import fs from "fs";
import path from "path";
import mongoose from "mongoose";
import { DB } from "../Config";
import Blog from "../Models/BlogModel";
import Users from "../Models/UserModels";
import { computeBlogStats, uniqueAuthorSlug } from "../Utils/BlogUtils";

const APPLY = process.argv.includes("--apply");

(async () => {
  await mongoose.connect(DB);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = path.join(
    __dirname,
    "../../seo-audit",
    `blog-backfill-backup-${stamp}.ndjson`,
  );
  let backedUp = 0;
  // Written before each update, so a crash mid-run still leaves a backup.
  const saveBackup = (entry: any) => {
    if (!backedUp) fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    fs.appendFileSync(backupPath, JSON.stringify(entry) + "\n");
    backedUp += 1;
  };

  const blogs: any[] = await Blog.find({}).lean();
  let postUpdates = 0;
  const report: string[] = [];

  for (const blog of blogs) {
    const stats = computeBlogStats(blog);
    const $set: any = {};
    if (!blog.status) $set.status = "published";
    if (!blog.publishedAt) $set.publishedAt = blog.createdAt;
    if (!blog.contentUpdatedAt) $set.contentUpdatedAt = blog.updatedAt ?? blog.createdAt;
    if (blog.wordCount !== stats.wordCount) $set.wordCount = stats.wordCount;
    if (blog.readingTime !== stats.readingTime) $set.readingTime = stats.readingTime;
    if (typeof blog.views !== "number") $set.views = 0;
    if (!Array.isArray(blog.tags)) $set.tags = [];
    if (!Object.keys($set).length) continue;

    postUpdates += 1;
    report.push(
      `${blog.id}  ${blog.slug}  → ${stats.wordCount} words, ${stats.readingTime} min${
        $set.publishedAt ? `, published ${new Date($set.publishedAt).toISOString().slice(0, 10)}` : ""
      }`,
    );
    if (APPLY) {
      saveBackup({ collection: "blogs", doc: blog });
      await Blog.updateOne({ _id: blog._id }, { $set }, { timestamps: false });
    }
  }

  const authorIds = Array.from(new Set(blogs.map((b) => String(b.authorDetails)).filter(Boolean)));
  const authors: any[] = await Users.find({ _id: { $in: authorIds } })
    .select("name authorSlug")
    .lean();
  let authorUpdates = 0;
  for (const author of authors) {
    if (author.authorSlug) continue;
    const slug = await uniqueAuthorSlug(author.name, author._id);
    authorUpdates += 1;
    report.push(`author ${author.name} → /blogs/author/${slug}`);
    if (APPLY) {
      saveBackup({ collection: "users", doc: { _id: author._id, authorSlug: author.authorSlug ?? null } });
      await Users.updateOne({ _id: author._id }, { $set: { authorSlug: slug } }, { timestamps: false });
    }
  }

  console.log(report.join("\n"));
  console.log(
    `\n${APPLY ? "Applied" : "Dry run"}: ${postUpdates}/${blogs.length} posts, ${authorUpdates}/${authors.length} authors${
      APPLY && backedUp ? `\nBackup: ${backupPath}` : ""
    }`,
  );
  await mongoose.disconnect();
})().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect();
  process.exit(1);
});
