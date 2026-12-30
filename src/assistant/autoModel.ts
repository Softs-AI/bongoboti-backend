/**
 * "Automatic" in the Dalal Chat settings: each message goes to the model that
 * suits it. The kind of work is read from the words alone, because asking a
 * model to decide would cost a second or more before every reply.
 */
export const AUTO_MODEL = "auto";

/** light: look something up. change: prepare a change. deep: weigh figures, advise, write. */
export type WorkKind = "light" | "change" | "deep";

export interface ModelStep {
  model: string;
  /** How much it thinks first; without it the model's own default. */
  effort?: "low" | "medium";
}

export interface ModelPlan {
  steps: ModelStep[];
  /** A model silent for this long gets company from the next one. */
  hedgeMs: number;
}

/**
 * Best first; the next one steps in when a model is slow or at its limit.
 * Measured on 2026-12-27 with this prompt and these tools: the lite models
 * answer in 2 to 5 seconds, 3.6 and 3.8 in about 30, so those come last.
 * 3-flash-preview thinks hard by default, which is slow, so it is told less.
 */
const PLANS: Record<WorkKind, ModelPlan> = {
  light: {
    hedgeMs: 3_000,
    steps: [
      { model: "gemini-3.5-flash-lite" },
      { model: "gemini-3.1-flash-lite" },
      { model: "gemini-3-flash-preview", effort: "low" },
      { model: "gemini-3.6-flash", effort: "low" },
      { model: "gemini-3.8-flash" },
    ],
  },
  change: {
    hedgeMs: 5_000,
    steps: [
      { model: "gemini-3-flash-preview", effort: "low" },
      { model: "gemini-3.5-flash-lite", effort: "low" },
      { model: "gemini-3.1-flash-lite", effort: "low" },
      { model: "gemini-3.6-flash", effort: "low" },
      { model: "gemini-3.8-flash" },
    ],
  },
  deep: {
    hedgeMs: 7_000,
    steps: [
      { model: "gemini-3-flash-preview", effort: "medium" },
      { model: "gemini-3.5-flash-lite", effort: "medium" },
      { model: "gemini-3.1-flash-lite", effort: "medium" },
      { model: "gemini-3.6-flash", effort: "low" },
      { model: "gemini-3.8-flash" },
    ],
  },
};

/** The model to try when a key or the connection is checked in automatic mode. */
export const AUTO_CHECK_MODEL = PLANS.light.steps[0].model;

const LONG_MESSAGE = 240;

// \b does not work next to Bengali letters, so those words are matched anywhere.
const DEEP =
  /\b(why|keno|how to|kivabe|kibhabe|compare|comparison|tulona|analy[sz]e|analysis|advice|suggest\w*|poramorsho|strategy|plan|improve|increase|barabo|barate|briefing|overview|obostha|ki ki (?:kaj|kora|korbo)|description|write|likhe|likho|explain|bujhao|bujhai)\b|কেন|কীভাবে|কিভাবে|তুলনা|বিশ্লেষণ|পরামর্শ|বাড়াব|বাড়াতে|পরিকল্পনা|অবস্থা|কী কী কাজ|কি কি কাজ|বিবরণ|লিখে|লেখো|বুঝিয়ে|ব্যাখ্যা/i;
const CHANGE =
  /\b(create|add|update|change|edit|delete|remove|cancel|refund|confirm|approve|hide|set|make|rename|banao|banaw|banai|toiri|jog|bodlao|bodlay|bodle|muche|komao|komay|baraw|barao|kore (?:dao|daw|den|dew|deo|diba)|koro|koren)\b|বানাও|বানান|তৈরি|যোগ কর|বদলা|মুছে|বাতিল কর|কনফার্ম কর|করে দা|করে দিন|কমাও|কমিয়ে|বাড়াও|লুকি/i;
/** A bare yes picks up what the last reply offered to do. */
const AGREES = /^\s*(ha+|hae|hya+|ji|ji ha|yes|yeah|ok|okay|thik ache|do it|হ্যাঁ|হ্যা|জি|ঠিক আছে)[\s,.!।]*$/i;

export const kindOfWork = (message: string, imageCount = 0): WorkKind => {
  const text = message.normalize("NFC").trim();
  if (DEEP.test(text) || text.length > LONG_MESSAGE || text.split(/\n+/).length > 3) return "deep";
  if (imageCount > 0 || CHANGE.test(text) || AGREES.test(text)) return "change";
  return "light";
};

/** Tool rounds since the merchant's last message. */
const roundsSoFar = (messages: { role: string }[]) => {
  const asked = messages.map((m) => m.role).lastIndexOf("user");
  return messages.slice(asked + 1).filter((m) => m.role === "assistant").length;
};

/**
 * The plan for each request of one turn. A message that looked simple but
 * needs a third round of lookups was not simple, so it gets the deep plan.
 */
export const autoPlan = (message: string, imageCount = 0) => {
  const kind = kindOfWork(message, imageCount);
  return (messages: { role: string }[]): ModelPlan =>
    PLANS[kind === "light" && roundsSoFar(messages) >= 2 ? "deep" : kind];
};
