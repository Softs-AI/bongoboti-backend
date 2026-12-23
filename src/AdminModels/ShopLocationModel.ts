const mongoose = require("mongoose");

const shopLocationSchema = new mongoose.Schema(
  {
    branchName: { type: String, required: true, trim: true },
    address: { type: String, required: false, default: "" },
    imageUrl: { type: String, required: false, default: null },
    mapLink: { type: String, required: false, default: "" },
  },
  { timestamps: true }
);

const ShopLocation = mongoose.model("ShopLocation", shopLocationSchema);

export default ShopLocation;
