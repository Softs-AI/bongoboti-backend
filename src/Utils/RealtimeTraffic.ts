import VisitorEvent from "../Models/VisitorEventModel";

/** A visitor counts as "active" if they fired an event this recently. */
const ACTIVE_WINDOW_MINUTES = 5;

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60 * 1000);

const countDistinctSessions = async (from: Date, to?: Date) => {
  const match: any = { createdAt: { $gte: from } };
  if (to) match.createdAt.$lt = to;

  const result = await VisitorEvent.aggregate([
    { $match: match },
    { $group: { _id: "$sessionId" } },
    { $count: "total" },
  ]);
  return result[0]?.total ?? 0;
};

const groupBreakdown = async (field: string, from: Date) => {
  const result = await VisitorEvent.aggregate([
    { $match: { createdAt: { $gte: from } } },
    { $group: { _id: { value: `$${field}`, session: "$sessionId" } } },
    { $group: { _id: "$_id.value", visitors: { $sum: 1 } } },
    { $sort: { visitors: -1 } },
    { $limit: 8 },
  ]);

  return result.map((item) => ({
    label: item._id || "Unknown",
    visitors: item.visitors,
  }));
};

/** Fills gaps so the chart has one point per minute across the window. */
const buildTimeline = (
  buckets: { _id: string; views: number }[],
  windowMinutes: number
) => {
  const map = new Map(buckets.map((bucket) => [bucket._id, bucket.views]));
  const timeline: { time: string; views: number }[] = [];
  const now = new Date();
  now.setSeconds(0, 0);

  for (let offset = windowMinutes - 1; offset >= 0; offset -= 1) {
    const point = new Date(now.getTime() - offset * 60 * 1000);
    const key = point.toISOString().slice(0, 16); // YYYY-MM-DDTHH:mm
    timeline.push({ time: point.toISOString(), views: map.get(key) ?? 0 });
  }
  return timeline;
};

export const buildRealtimeTraffic = async (windowMinutes = 30) => {
  const windowStart = minutesAgo(windowMinutes);
  const activeFrom = minutesAgo(ACTIVE_WINDOW_MINUTES);
  const previousFrom = minutesAgo(ACTIVE_WINDOW_MINUTES * 2);
  const hourAgo = minutesAgo(60);

  const [
    activeVisitors,
    previousActiveVisitors,
    hourlyCounts,
    timelineBuckets,
    topPages,
    sources,
    devices,
    countries,
    recentEvents,
  ] = await Promise.all([
    countDistinctSessions(activeFrom),
    countDistinctSessions(previousFrom, activeFrom),

    VisitorEvent.aggregate([
      { $match: { createdAt: { $gte: hourAgo } } },
      { $group: { _id: "$type", total: { $sum: 1 } } },
    ]),

    VisitorEvent.aggregate([
      { $match: { createdAt: { $gte: windowStart }, type: "page_view" } },
      {
        $group: {
          _id: {
            $dateToString: { format: "%Y-%m-%dT%H:%M", date: "$createdAt" },
          },
          views: { $sum: 1 },
        },
      },
    ]),

    VisitorEvent.aggregate([
      { $match: { createdAt: { $gte: windowStart }, type: "page_view" } },
      {
        $group: {
          _id: "$path",
          views: { $sum: 1 },
          title: { $first: "$title" },
          sessions: { $addToSet: "$sessionId" },
        },
      },
      {
        $project: {
          views: 1,
          title: 1,
          activeUsers: { $size: "$sessions" },
        },
      },
      { $sort: { activeUsers: -1, views: -1 } },
      { $limit: 8 },
    ]),

    groupBreakdown("source", windowStart),
    groupBreakdown("device", windowStart),
    groupBreakdown("country", windowStart),

    VisitorEvent.find({
      createdAt: { $gte: windowStart },
      type: { $ne: "heartbeat" },
    })
      .sort({ createdAt: -1 })
      .limit(25)
      .select("type path title country device createdAt"),
  ]);

  const countByType = (type: string) =>
    hourlyCounts.find((item: any) => item._id === type)?.total ?? 0;

  return {
    activeVisitors,
    previousActiveVisitors,
    pageViewsLastHour: countByType("page_view"),
    addToCartLastHour: countByType("add_to_cart"),
    ordersLastHour: countByType("order_placed"),
    timeline: buildTimeline(timelineBuckets as any, windowMinutes),
    topPages: topPages.map((page: any) => ({
      path: page._id,
      title: page.title,
      views: page.views,
      activeUsers: page.activeUsers,
    })),
    sources,
    devices,
    countries,
    recentEvents: recentEvents.map((event: any) => ({
      id: String(event._id),
      type: event.type,
      path: event.path,
      label: event.title || event.path,
      country: event.country,
      device: event.device,
      time: event.createdAt,
    })),
    updatedAt: new Date().toISOString(),
  };
};
