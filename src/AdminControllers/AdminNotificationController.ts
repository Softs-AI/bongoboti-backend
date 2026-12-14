import { RequestHandler } from "express";
import mongoose from "mongoose";
import AdminNotification from "../AdminModels/AdminNotificationModel";
import Users from "../Models/UserModels";
import {
  NOTIFICATION_RECIPIENT_ROLES,
  pingAdminNotifications,
} from "../Utils/AdminNotifications";

/**
 * Admin notifications. "Read" is per admin: each notification keeps the list
 * of admins who opened it (readBy), so marking one unread only affects you.
 */

const viewerOf = (req: any) => req.body.user;

const canSee = (user: any) =>
  user && NOTIFICATION_RECIPIENT_ROLES.includes(user.role);

const forbidden = (res: any) =>
  res
    .status(403)
    .json({ status: false, message: "Notifications are for admins only" });

const buildFilter = (query: any, userId: any) => {
  const filter: any = {};
  const { status, type, severity, search, from, to } = query;
  if (status === "unread") filter["readBy.user"] = { $ne: userId };
  if (status === "read") filter["readBy.user"] = userId;
  if (type && type !== "all") {
    // "order" / "product" are groups; anything else is one exact type.
    if (type === "order") filter.entityType = "order";
    else if (type === "product") filter.entityType = "product";
    else filter.type = type;
  }
  if (severity && severity !== "all") filter.severity = severity;
  if (search && String(search).trim()) {
    const rx = new RegExp(
      String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      "i",
    );
    filter.$or = [
      { title: rx },
      { message: rx },
      { entityId: rx },
      { entityLabel: rx },
      { actorName: rx },
    ];
  }
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = new Date(`${from}T00:00:00.000Z`);
    if (to) filter.createdAt.$lte = new Date(`${to}T23:59:59.999Z`);
  }
  return filter;
};

const shape = (doc: any, userId: string) => {
  const mine = (doc.readBy ?? []).find(
    (entry: any) => String(entry.user?._id ?? entry.user) === userId,
  );
  return {
    _id: doc._id,
    type: doc.type,
    severity: doc.severity,
    title: doc.title,
    message: doc.message,
    entityType: doc.entityType,
    entityId: doc.entityId,
    entityLabel: doc.entityLabel,
    link: doc.link,
    actorName: doc.actorName,
    actorRole: doc.actorRole,
    changeCount: (doc.changes ?? []).length,
    readCount: (doc.readBy ?? []).length,
    isRead: Boolean(mine),
    readAt: mine?.readAt ?? null,
    createdAt: doc.createdAt,
  };
};

const unreadCountFor = (userId: any) =>
  AdminNotification.countDocuments({ "readBy.user": { $ne: userId } });

export const adminGetNotifications: RequestHandler = async (req, res) => {
  const user = viewerOf(req);
  if (!canSee(user)) return forbidden(res);
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const size = Math.min(100, Math.max(1, Number(req.query.size) || 20));
    const filter = buildFilter(req.query, user._id);

    const [docs, count, unreadCount] = await Promise.all([
      AdminNotification.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * size)
        .limit(size)
        .select("-changes -meta")
        .lean(),
      AdminNotification.countDocuments(filter),
      unreadCountFor(user._id),
    ]);

    res.status(200).json({
      status: true,
      count,
      unreadCount,
      page,
      size,
      results: docs.map((doc: any) => shape(doc, String(user._id))),
    });
  } catch (error: any) {
    res.status(500).json({ status: false, message: error.message });
  }
};

export const adminGetUnreadNotificationCount: RequestHandler = async (
  req,
  res,
) => {
  const user = viewerOf(req);
  if (!canSee(user)) return forbidden(res);
  try {
    res
      .status(200)
      .json({ status: true, unreadCount: await unreadCountFor(user._id) });
  } catch (error: any) {
    res.status(500).json({ status: false, message: error.message });
  }
};

export const adminGetNotificationDetails: RequestHandler = async (req, res) => {
  const user = viewerOf(req);
  if (!canSee(user)) return forbidden(res);
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id))
    return res
      .status(404)
      .json({ status: false, message: "Notification not found" });
  try {
    // Opening it marks it read for this admin (only if not read already, so
    // the first read time is kept).
    const marked = await AdminNotification.updateOne(
      { _id: id, "readBy.user": { $ne: user._id } },
      { $push: { readBy: { user: user._id, readAt: new Date() } } },
    );
    if (marked.modifiedCount) pingAdminNotifications();

    const doc: any = await AdminNotification.findById(id)
      .populate("readBy.user", "name email role profilePicture")
      .populate("actor", "name email role profilePicture")
      .lean();
    if (!doc)
      return res
        .status(404)
        .json({ status: false, message: "Notification not found" });

    const readIds = new Set(
      (doc.readBy ?? []).map((entry: any) => String(entry.user?._id ?? entry.user)),
    );
    const recipients = await Users.find({
      role: { $in: NOTIFICATION_RECIPIENT_ROLES },
    })
      .select("name email role profilePicture")
      .lean();
    const notReadBy = recipients.filter(
      (recipient: any) => !readIds.has(String(recipient._id)),
    );

    const mine = (doc.readBy ?? []).find(
      (entry: any) => String(entry.user?._id ?? entry.user) === String(user._id),
    );

    res.status(200).json({
      status: true,
      result: {
        ...doc,
        readBy: (doc.readBy ?? [])
          .filter((entry: any) => entry.user)
          .sort(
            (a: any, b: any) =>
              new Date(a.readAt).getTime() - new Date(b.readAt).getTime(),
          ),
        notReadBy,
        isRead: Boolean(mine),
        readAt: mine?.readAt ?? null,
      },
      unreadCount: await unreadCountFor(user._id),
    });
  } catch (error: any) {
    res.status(500).json({ status: false, message: error.message });
  }
};

export const adminMarkNotificationRead: RequestHandler = async (req, res) => {
  const user = viewerOf(req);
  if (!canSee(user)) return forbidden(res);
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id))
    return res
      .status(404)
      .json({ status: false, message: "Notification not found" });
  try {
    await AdminNotification.updateOne(
      { _id: id, "readBy.user": { $ne: user._id } },
      { $push: { readBy: { user: user._id, readAt: new Date() } } },
    );
    pingAdminNotifications();
    res.status(200).json({
      status: true,
      message: "Marked as read",
      unreadCount: await unreadCountFor(user._id),
    });
  } catch (error: any) {
    res.status(500).json({ status: false, message: error.message });
  }
};

/** Unread for this admin only; everyone else's read state is untouched. */
export const adminMarkNotificationUnread: RequestHandler = async (req, res) => {
  const user = viewerOf(req);
  if (!canSee(user)) return forbidden(res);
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id))
    return res
      .status(404)
      .json({ status: false, message: "Notification not found" });
  try {
    await AdminNotification.updateOne(
      { _id: id },
      { $pull: { readBy: { user: user._id } } },
    );
    pingAdminNotifications();
    res.status(200).json({
      status: true,
      message: "Marked as unread",
      unreadCount: await unreadCountFor(user._id),
    });
  } catch (error: any) {
    res.status(500).json({ status: false, message: error.message });
  }
};

export const adminMarkAllNotificationsRead: RequestHandler = async (
  req,
  res,
) => {
  const user = viewerOf(req);
  if (!canSee(user)) return forbidden(res);
  try {
    const result = await AdminNotification.updateMany(
      { "readBy.user": { $ne: user._id } },
      { $push: { readBy: { user: user._id, readAt: new Date() } } },
    );
    pingAdminNotifications();
    res.status(200).json({
      status: true,
      message: `${result.modifiedCount} notification${
        result.modifiedCount === 1 ? "" : "s"
      } marked as read`,
      unreadCount: 0,
    });
  } catch (error: any) {
    res.status(500).json({ status: false, message: error.message });
  }
};
