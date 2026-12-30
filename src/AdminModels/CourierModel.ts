const mongoose = require("mongoose");

/**
 * One saved courier account. Credentials live here (set from the admin panel's
 * Integration page), not in environment variables, so a shop can hold several
 * accounts, switch between them per order, and rotate keys without a redeploy.
 *
 * Which fields each courier uses:
 *  - PATHAO:    apiKey = client id, apiSecret = client secret, username,
 *               password, storeId
 *  - STEADFAST: apiKey = Api-Key, apiSecret = Secret-Key
 *  - REDX:      apiKey = API access token, storeId = default pickup store,
 *               shopId = merchant shop id (public tracking page),
 *               apiSecret = token RedX must send back on webhook calls
 *  - CARRYBEE:  apiKey = Client-ID, apiSecret = Client-Secret,
 *               clientContext = Client-Context, storeId, webhookSecret
 */
const courierSchema = new mongoose.Schema(
  {
    nickname: { type: String, required: true },
    courierType: {
      type: String,
      enum: ["PATHAO", "STEADFAST", "REDX", "CARRYBEE"],
      required: true,
    },
    apiKey: { type: String, required: true },
    apiSecret: {
      type: String,
      required: function (this: { courierType?: string }) {
        return this.courierType !== "REDX";
      },
    },
    username: { type: String, required: false },
    password: { type: String, required: false },
    storeId: { type: String, required: false },
    shopId: { type: String, required: false },
    clientContext: { type: String, required: false },
    webhookSecret: { type: String, required: false },
  },
  { timestamps: true },
);

const Courier = mongoose.model("Courier", courierSchema);

export default Courier;
