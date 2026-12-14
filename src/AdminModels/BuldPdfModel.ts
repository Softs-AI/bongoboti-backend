const mongoose = require("mongoose");

const productSchema = new mongoose.Schema({
  productId: {
    type: String,
    required: true,
  },
  name: {
    type: String,
    required: true,
  },
  size: {
    type: String,
    required: true,
  },
  image: {
    type: String,
    required: true,
  },
  price: {
    type: Number,
    required: true,
  },
  discountPrice: {
    type: Number,
    default: 0,
  },
  buyingPrice: {
    type: Number,
    default: 0,
  },
  quantity: {
    type: Number,
    required: true,
  },
  brand: {
    type: String,
    required: true,
  },
  category: {
    type: String,
    required: true,
  },
});

const trackingHistorySchema = new mongoose.Schema({
  time: {
    type: Date,
    required: true,
  },
  message: {
    type: String,
    required: true,
  },
});

const notesSchema = new mongoose.Schema({
  name: { type: String, require: false },
  time: {
    type: Date,
    required: false,
  },
  message: {
    type: String,
    required: false,
  },
});

const orderSchema = new mongoose.Schema(
  {
    orderId: {
      type: String,
      required: true,
    },
    userId: {
      type: String,
      required: true,
    },
    name: {
      type: String,
      required: true,
    },
    phoneNumber: {
      type: String,
      required: true,
    },
    email: {
      type: String,
      required: false,
    },
    division: {
      type: String,
      required: false,
    },
    district: {
      type: String,
      required: false,
    },
    zipCode: {
      type: String,
      required: false,
      default: "",
    },
    deliveryAddress: {
      type: String,
      required: true,
    },
    deliveryMethod: {
      type: String,
      required: false,
    },
    paymentMethod: {
      type: String,
      required: true,
    },
    bkashNumber: {
      type: String,
      required: false,
    },
    transactionId: {
      type: String,
      required: false,
    },
    orderStatus: {
      type: String,
      required: false,
      default: "Pending",
    },
    trackingHistory: [trackingHistorySchema],
    courierTracking: {
      type: String,
      required: false,
      default: "",
    },
    notes: [notesSchema],
    products: [productSchema],
    productPrice: {
      type: Number,
      required: true,
    },
    deliveryCharge: {
      type: Number,
      required: true,
    },
    delivery: {
      type: String,
      required: true,
    },
    deliveryCost: {
      type: Number,
      required: true,
      default: 80,
    },
    discount: {
      type: Number,
      required: true,
    },
    couponDiscount: {
      type: Number,
      required: false,
      default: 0,
    },
    adminDiscount: {
      type: Number,
      required: false,
      default: 0,
    },
    totalAmount: {
      type: Number,
      required: true,
    },
    paidAmount: {
      type: Number,
      required: false,
      default: 0,
    },
    userSubmittedAmount: {
      type: Number,
      required: false,
      default: 0,
    },
    dueAmount: {
      type: Number,
      required: false,
      default: 0,
    },
    orderType: {
      type: String,
      required: false,
    },
    createdBy: {
      type: String,
      required: false,
    },
    createdFrom: {
      type: String,
      required: false,
      default: "admin panel",
    },
    updatedBy: {
      type: String,
      required: false,
    },
  },
  { timestamps: true }
);

const bulkPdfSchema = new mongoose.Schema({ orders: [orderSchema] });

const BulkPdf = mongoose.model("BulkPdf", bulkPdfSchema);

export default BulkPdf;

export interface OrderedProductType {
  productId: string;
  name: string;
  size: string;
  image: string;
  price: number;
  discountPrice: number;
  buyingPrice: number;
  quantity: number;
  brand: string;
  category: string;
}

export interface TrackingHistoryType {
  time: Date;
  message: string;
}

export interface NotesType {
  name?: string;
  time?: Date;
  message?: string;
}

export interface OrderType {
  orderId: string;
  userId: string;
  name: string;
  phoneNumber: string;
  email?: string;
  division: string;
  district: string;
  deliveryAddress: string;
  deliveryMethod?: string;
  paymentMethod: string;
  bkashNumber?: string;
  transactionId?: string;
  orderStatus: string;
  trackingHistory: TrackingHistoryType[];
  courierTracking?: string;
  notes: NotesType[];
  products: OrderedProductType[];
  productPrice: number;
  deliveryCharge: number;
  deliveryCost: number;
  delivery: string;
  discount: number;
  couponDiscount?: number;
  totalAmount: number;
  paidAmount?: number;
  userSubmittedAmount?: number;
  dueAmount?: number;
  orderType?: string;
  createdBy?: string;
  createdFrom: string;
  updatedBy?: string;
  createdAt?: Date;
  updatedAt?: Date;
}
