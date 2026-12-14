import { RequestHandler } from "express";
import HomepageSections from "../Models/HomepageOffersModel";
import { selectedItems } from "../Utils/commonUtils";

/**
 * Colour and animation fields are schema-validated, and a rejected value is the
 * admin's mistake to fix — report it as a 400 with the reason instead of an
 * anonymous 500.
 */
const respondToSaveError = (error: any, res: any) => {
  if (error?.name === "ValidationError") {
    return res.status(400).json({
      success: false,
      message: Object.values(error.errors ?? {})
        .map((detail: any) => detail.message)
        .join(", "),
    });
  }
  return res.status(500).json({ success: false, message: "Server error" });
};

export const createSpecialOffer: RequestHandler = async (req, res) => {
  try {
    const newOffer = await HomepageSections.create(req.body);

    return res.status(201).json({
      success: true,
      message: "Special offer created successfully",
      data: newOffer,
    });
  } catch (error) {
    console.error("Error creating special offer:", error);
    return respondToSaveError(error, res);
  }
};

export const getAllSpecialOffers: RequestHandler = async (req, res) => {
  try {
    const offers = await HomepageSections.find()
      .populate({
        path: "products",
        model: "Product",
        select: selectedItems,
      })
      .sort({ order: 1 }); // 👈 important
    // .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      results: offers,
      message: "Special offers retrieved successfully",
    });
  } catch (error) {
    console.error("Error fetching offers:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

export const getSingleSpecialOffer: RequestHandler = async (req, res) => {
  try {
    const { id } = req.params;

    const offer = await HomepageSections.findById(id).populate({
      path: "products",
      model: "Product",
      select: selectedItems,
    });

    if (!offer) {
      return res.status(404).json({
        success: false,
        message: "Special offer not found",
      });
    }

    return res.status(200).json({
      success: true,
      result: offer,
      message: "Special offer retrieved successfully",
    });
  } catch (error) {
    console.error("Error fetching offer:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};
export const getSingleSpecialOfferBySlug: RequestHandler = async (req, res) => {
  try {
    const { slug } = req.params;

    const offer = await HomepageSections.findOne({
      slug
    }).populate({
      path: "products",
      model: "Product",
      select: selectedItems,
    });

    if (!offer) {
      return res.status(404).json({
        success: false,
        message: "Special offer not found",
      });
    }

    return res.status(200).json({
      success: true,
      result: offer,
      message: "Special offer retrieved successfully",
    });
  } catch (error) {
    console.error("Error fetching offer:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

export const updateSpecialOffer: RequestHandler = async (req, res) => {
  try {
    const { id } = req.params;

    const updatedOffer = await HomepageSections.findByIdAndUpdate(
      id,
      { $set: req.body },
      // Schema validators (hex colours, animation enums) do not run on updates
      // unless asked for, and the admin form writes those fields on every save.
      { new: true, runValidators: true },
    );

    if (!updatedOffer) {
      return res.status(404).json({
        success: false,
        message: "Special offer not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Special offer updated successfully",
      data: updatedOffer,
    });
  } catch (error) {
    console.error("Error updating offer:", error);
    return respondToSaveError(error, res);
  }
};

export const deleteSpecialOffer: RequestHandler = async (req, res) => {
  try {
    const { id } = req.params;

    const deletedOffer = await HomepageSections.findByIdAndDelete(id);

    if (!deletedOffer) {
      return res.status(404).json({
        success: false,
        message: "Special offer not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Special offer deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting offer:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

/** Just enough to draw a navbar chip — the products are irrelevant here. */
const NAVBAR_FIELDS =
  "title slug navbarLabel navbarBgColor navbarTextColor navbarBorderColor navbarAnimation order";

/**
 * GET /v1/offers/navbar — offers an admin has pinned to the storefront navbar.
 *
 * Opt-in, so this filters on `true`: an offer that predates `showInNavbar`
 * has no value stored and stays out of the navbar until someone enables it.
 */
export const getNavbarSpecialOffers: RequestHandler = async (req, res) => {
  try {
    const offers = await HomepageSections.find({ showInNavbar: true })
      .select(NAVBAR_FIELDS)
      .sort({ order: 1 })
      .lean();

    return res.status(200).json({
      success: true,
      results: offers,
      message: "Navbar offers retrieved successfully",
    });
  } catch (error) {
    console.error("Error fetching navbar offers:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

export const reorderSpecialOffers: RequestHandler = async (req, res) => {
  try {
    const { ids } = req.body;

    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid ids array",
      });
    }

    const bulkOps = ids.map((id: string, index: number) => ({
      updateOne: {
        filter: { _id: id },
        update: { $set: { order: index } },
      },
    }));

    await HomepageSections.bulkWrite(bulkOps);

    return res.status(200).json({
      success: true,
      message: "Offers reordered successfully",
    });
  } catch (error) {
    console.error("Error reordering offers:", error);
    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};
