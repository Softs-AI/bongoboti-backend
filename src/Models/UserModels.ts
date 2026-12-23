const mongoose = require("mongoose");

export interface UserDataType {
  name: string;
  email: string;
  profilePicture: string;
  role: string;
  mobileNumber: string;
  username: string;
  password: string;
  signUpMethod: string;
  signUpBy: string;
  division: string;
  district: string;
  zipCode: string;
  deliveryAddress: string;
  dateOfBirth: Date | null;
  birthMonth: number | null;
  birthDay: number | null;
  lastBirthdayGreetingYear: number | null;
  lastBirthdayGreetingAt: Date | null;
  totalOrderCount: number;
  totalOrderAmount: number;
  totalCompletedOrderCount: number;
  totalCompletedOrderAmount: number;
  totalConfirmedOrderCount: number;
  totalConfirmedOrderAmount: number;
  totalPendingOrderCount: number;
  totalPendingOrderAmount: number;
  totalCanceledOrderCount: number;
  totalCanceledOrderAmount: number;
  isSuspended: boolean;
  referralCode: string;
  referredBy: any;
  referralCodeUsed: string;
  referralUsedAt: Date | null;
  walletPoints: number;
}
const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    email: { type: String, required: false },
    profilePicture: { type: String, required: false, default: "" },
    role: { type: String, required: true, default: "user" },
    mobileNumber: { type: String, required: false, default: "" },
    otp: { type: String, required: false, default: "" },
    otpExpiresAt: { type: Date, required: false, default: null },
    // Admin panel password reset. `select: false` keeps these out of every
    // response that returns a whole user.
    adminResetOtpHash: { type: String, select: false },
    adminResetExpiresAt: { type: Date, select: false },
    adminResetAttempts: { type: Number, select: false },
    adminResetSentAt: { type: Date, select: false },
    adminResetWindowStart: { type: Date, select: false },
    adminResetSendCount: { type: Number, select: false },
    username: { type: String, required: false, default: "" },
    isSuspended: { type: Boolean, required: false, default: false },
    isIpSuspended: { type: Boolean, required: false, default: false },
    suspendedIpAddress: { type: String, required: false, default: null },
    password: { type: String, required: false, default: "" },
    signUpMethod: { type: String, required: false, default: "none" },
    signUpBy: { type: String, required: false, default: "admin" },
    division: { type: String, required: false, default: "" },
    district: { type: String, required: false, default: "" },
    zipCode: { type: String, required: false, default: "" },
    deliveryAddress: { type: String, required: false, default: "" },
    dateOfBirth: { type: Date, required: false, default: null },
    // Denormalised from `dateOfBirth` so the birthday greeting job can ask
    // "whose birthday is today?" against an index instead of scanning users.
    birthMonth: { type: Number, required: false, default: null },
    birthDay: { type: Number, required: false, default: null },
    // The year of the last greeting sent, claimed before the SMS goes out so a
    // restart mid-sweep — or a second instance — cannot wish anyone twice.
    lastBirthdayGreetingYear: { type: Number, required: false, default: null },
    lastBirthdayGreetingAt: { type: Date, required: false, default: null },
    totalOrderCount: { type: Number, required: false, default: 0 },
    totalOrderAmount: { type: Number, required: false, default: 0 },
    totalCompletedOrderCount: { type: Number, required: false, default: 0 },
    totalCompletedOrderAmount: { type: Number, required: false, default: 0 },
    totalConfirmedOrderCount: { type: Number, required: false, default: 0 },
    totalConfirmedOrderAmount: { type: Number, required: false, default: 0 },
    totalPendingOrderCount: { type: Number, required: false, default: 0 },
    totalPendingOrderAmount: { type: Number, required: false, default: 0 },
    totalCanceledOrderCount: { type: Number, required: false, default: 0 },
    totalCanceledOrderAmount: { type: Number, required: false, default: 0 },
    totalReturnedOrderCount: { type: Number, required: false, default: 0 },
    totalReturnedOrderAmount: { type: Number, required: false, default: 0 },
    userIpAddress: { type: String, required: false },
    // Referral & wallet. `referralCode` is this user's own shareable 6-character
    // code. `referredBy` is set once they have used somebody else's code, which
    // is what enforces "a referral code can be used only once" per customer.
    referralCode: { type: String, required: false, default: undefined },
    referredBy: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "Users",
      default: null,
    },
    referralCodeUsed: { type: String, required: false, default: "" },
    // Codes this customer had before (e.g. the old digits-only ones). They
    // keep working, so anything already shared still reaches the right person.
    legacyReferralCodes: { type: [String], required: false, default: [] },
    referralUsedAt: { type: Date, required: false, default: null },
    // 1 point = 1 taka. Only ever changed through Utils/ReferralWallet.
    walletPoints: { type: Number, required: false, default: 0, min: 0 },

    // Blog author profile (admins who write or review posts). Shown on
    // /blogs/author/{authorSlug} and in every article's author box.
    authorSlug: { type: String, required: false, default: undefined },
    designation: { type: String, required: false, default: "" }, // job title
    bio: { type: String, required: false, default: "" },
    expertise: { type: [String], required: false, default: [] },
    credentials: { type: String, required: false, default: "" },
    facebookUrl: { type: String, required: false, default: "" },
    instagramUrl: { type: String, required: false, default: "" },
    linkedInUrl: { type: String, required: false, default: "" },
    twitterUrl: { type: String, required: false, default: "" },
    youtubeUrl: { type: String, required: false, default: "" },
    websiteUrl: { type: String, required: false, default: "" },
  },
  { timestamps: true },
);

userSchema.index(
  { authorSlug: 1 },
  { unique: true, partialFilterExpression: { authorSlug: { $type: "string" } } },
);

// Unique only among users that have a code (existing users get one lazily).
userSchema.index(
  { referralCode: 1 },
  { unique: true, partialFilterExpression: { referralCode: { $type: "string" } } },
);

userSchema.index({ legacyReferralCodes: 1 }, { sparse: true });

// Every new account gets its code, whichever signup path created it.
userSchema.pre("save", async function (this: any, next: any) {
  try {
    if (this.isNew && !this.referralCode) {
      const { generateUniqueReferralCode } = require("../Utils/ReferralWallet");
      this.referralCode = await generateUniqueReferralCode();
    }
    next();
  } catch (error) {
    next(error);
  }
});

// Sparse: most of the collection has no birthday yet, and only the ones that
// do are ever looked up this way.
userSchema.index({ birthMonth: 1, birthDay: 1 }, { sparse: true });

const Users = mongoose.model("Users", userSchema);

export default Users;
