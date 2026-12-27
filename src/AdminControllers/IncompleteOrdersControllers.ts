import { RequestHandler } from "express";
import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import Order from "../Models/OrderModel";
import { tellDraftCancelled } from "../calls/queue";
import { noteActivity } from "../messenger/activity";
import { DRAFT_PREFIX } from "../messenger/orderDraft";
import { attachLabels } from "../Utils/productAttributes";

export const createOrUpdateIncompleteOrder: RequestHandler = async (
  req,
  res
) => {
  try {
    const {
      sessionId,
      name,
      phoneNumber,
      deliveryAddress,
      userIpAddress,
      notes,
      products,
      status,
    } = req.body;

    if (!sessionId) {
      return res.status(400).json({ message: "sessionId is required" });
    }
    // This route has no login: a query object, or a Messenger draft's id, would
    // open somebody else's order.
    if (typeof sessionId !== "string" || sessionId.startsWith(DRAFT_PREFIX)) {
      return res.status(400).json({ message: "sessionId is not valid" });
    }

    const normalizedPhoneNumber = String(phoneNumber || "").trim();

    if (normalizedPhoneNumber) {
      const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

      const recentOrder = await Order.findOne({
        phoneNumber: normalizedPhoneNumber,
        createdAt: { $gte: oneHourAgo },
      }).select("_id");

      if (recentOrder) {
        return res.status(200).json({
          success: false,
          message:
            "A recent order exists for this phone number. Skipping incomplete order creation.",
        });
      }
    }

    // Build the update object only with provided fields
    const updateData: any = {};

    if (name) updateData.name = name;
    if (phoneNumber) updateData.phoneNumber = normalizedPhoneNumber;
    if (deliveryAddress) updateData.deliveryAddress = deliveryAddress;
    if (userIpAddress) updateData.userIpAddress = userIpAddress;
    if (notes) updateData.notes = notes;
    if (products) updateData.products = products;
    if (status) updateData.status = status;

    // Upsert (update if exists, create if not)
    const incompleteOrder = await IncompleteOrders.findOneAndUpdate(
      { sessionId },
      { $set: updateData },
      { new: true, upsert: true }
    );

    return res.status(200).json({
      message: "Incomplete order saved successfully",
      data: incompleteOrder,
    });
  } catch (error) {
    console.error("Error saving incomplete order:", error);
    return res.status(500).json({ message: "Server error", error });
  }
};

export const getIncompleteOrders: RequestHandler = async (req, res) => {
  try {
    const {
      name,
      phoneNumber,
      status,
      source,
      page = 1,
      size = 10,
    } = req.query as {
      name?: string;
      phoneNumber?: string;
      status?: string;
      source?: string;
      page?: any;
      size?: any;
    };

    const filters: any = {};

    // Apply filters only if provided
    if (name) {
      filters.name = { $regex: name, $options: "i" }; // case-insensitive
    }

    if (phoneNumber) {
      filters.phoneNumber = { $regex: phoneNumber, $options: "i" };
    }

    if (status) {
      filters.status = status;
    }

    // Only the Messenger AI's drafts have an id that starts like this.
    const fromMessenger = new RegExp(`^${DRAFT_PREFIX}`);
    if (source === "messenger") filters.sessionId = fromMessenger;
    if (source === "website") filters.sessionId = { $not: fromMessenger };

    const skip = (Number(page) - 1) * Number(size);

    // Fetch paginated results
    const [data, total] = await Promise.all([
      IncompleteOrders.find(filters)
        .sort({ createdAt: -1 }) // newest first
        .skip(skip)
        .limit(Number(size))
        .populate({
          path: "products.productDetails",
          model: "Product",
          select:
            "name price discountPrice mainImageUrl productCategory slug _id deal rating brand isAvailable isPreOrder optionIds variants",
        })
        .lean(),
      IncompleteOrders.countDocuments(filters),
    ]);

    await attachLabels(data.flatMap((o: any) => (o.products ?? []).map((l: any) => l.productDetails)));

    return res.status(200).json({
      success: true,
      message: "Incomplete orders fetched successfully",
      total,
      page: Number(page),
      pages: Math.ceil(total / Number(size)),
      data,
    });
  } catch (error) {
    console.error("Error fetching incomplete orders:", error);
    return res.status(500).json({
      success: false,
      message: "Server error",
      error,
    });
  }
};

export const updateIncompleteOrderStatus: RequestHandler = async (req, res) => {
  try {
    const { _id } = req.params;
    const { status } = req.body;

    if (!_id) {
      return res.status(400).json({ message: "_id is required" });
    }

    if (!status) {
      return res.status(400).json({ message: "Status is required" });
    }

    const before = await IncompleteOrders.findOneAndUpdate(
      { _id },
      { status }
    );

    if (!before) {
      return res.status(404).json({ message: "Order not found" });
    }
    if (status === "Cancelled" && before.status !== "Cancelled") void tellDraftCancelled(before);
    const updatedOrder = await IncompleteOrders.findById(_id);

    return res.status(200).json({
      success: true,
      message: "Order status updated successfully",
      data: updatedOrder,
    });
  } catch (error) {
    console.error("Error updating status:", error);
    return res
      .status(500)
      .json({ success: false, message: "Server error", error });
  }
};

export const deleteIncompleteOrder: RequestHandler = async (req, res) => {
  try {
    const { _id } = req.params;

    if (!_id) {
      return res.status(400).json({ message: "_id is required" });
    }

    const deletedOrder = await IncompleteOrders.findOneAndDelete({ _id });

    if (!deletedOrder) {
      return res.status(404).json({ message: "Order not found" });
    }
    if (String(deletedOrder.sessionId).startsWith(DRAFT_PREFIX)) {
      void noteActivity(deletedOrder.sessionId.slice(DRAFT_PREFIX.length), { kind: "dropped" });
    }

    return res.status(200).json({
      success: true,
      message: "Incomplete order deleted successfully",
      data: deletedOrder,
    });
  } catch (error) {
    console.error("Error deleting incomplete order:", error);
    return res
      .status(500)
      .json({ success: false, message: "Server error", error });
  }
};

export const adminAddNoteToIncompleteOrder: RequestHandler = async (
  req,
  res,
) => {
  const { orderId } = req.params;
  const { note } = req.body;
  try {
    // Find the order by orderId and push the new note into the notes array
    const updatedOrder = await IncompleteOrders.findOneAndUpdate(
      { _id: orderId }, // Find the order by orderId
      {
        $push: {
          notes: {
            name: note.name,
            message: note.message ?? "",
            time: new Date(),
          },
        }, // Add new note to notes array
      },
      { new: true }, // Return the updated document
    );

    if (!updatedOrder) {
      throw new Error("Order not found");
    }

    return res.status(200).json({
      message: "Note Added Successfully",
      status: true,
      result: note,
    });
  } catch (error) {
    console.error("Error adding note to order:", error);
    throw error;
  }
};

export const deleteIncompleteOrdersByPhoneNumber: RequestHandler = async (
  req,
  res,
) => {
  const phoneNumber = String(req.query.phoneNumber || "").trim();

  try {
    if (!phoneNumber) {
      return res.status(400).json({ message: "phoneNumber is required" });
    }

    const deleteResult = await IncompleteOrders.deleteMany({
      phoneNumber,
      // No login here either: Messenger drafts are only for staff to remove.
      sessionId: { $not: new RegExp(`^${DRAFT_PREFIX}`) },
    });

    if (!deleteResult.deletedCount) {
      return res.status(404).json({
        success: false,
        message: "No incomplete orders found for this phone number",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Incomplete orders deleted successfully",
      deletedCount: deleteResult.deletedCount,
    });
  } catch (error) {
    console.error("Error deleting incomplete orders by phone number:", error);
    return res
      .status(500)
      .json({ success: false, message: "Server error", error });
  }
};
