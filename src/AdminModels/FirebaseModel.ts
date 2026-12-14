const mongoose = require("mongoose");

export interface FirebaseTokenType {
  createdAt: Date;
  updatedAt: Date;
  token: string;
}
const firebaseSchema = new mongoose.Schema(
  {
    token: { type: String, required: true, unique: true },
  },
  { timestamps: true }
);

const FirebaseTokens = mongoose.model("FirebaseTokens", firebaseSchema);

export default FirebaseTokens;
