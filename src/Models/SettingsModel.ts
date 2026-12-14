import mongoose from "mongoose";

export interface ISetting {
  _id?: string;
  productSerial: number;
  orderSerial: number;
  blogSerial: number;
  brandSerial: number;
  categorySerial: number;
  subCategorySerial: number;
  occasionSerial: number;
  fabricSerial: number;
}

const settingSchema = new mongoose.Schema<ISetting>({
  productSerial: {
    type: Number,
    default: 1,
  },
  orderSerial: {
    type: Number,
    default: 1,
  },
  blogSerial: {
    type: Number,
    default: 1,
  },
  brandSerial: {
    type: Number,
    default: 1,
  },
  categorySerial: {
    type: Number,
    default: 1,
  },
  subCategorySerial: {
    type: Number,
    default: 1,
  },
  occasionSerial: {
    type: Number,
    default: 1,
  },
  fabricSerial: {
    type: Number,
    default: 1,
  },
});

const Setting = mongoose.model("Setting", settingSchema);

export default Setting;
