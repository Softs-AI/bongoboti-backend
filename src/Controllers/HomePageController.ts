import { RequestHandler } from "express";
import Banner from "../Models/BannerModel";
import Category from "../Models/CategoriesModel";
// import { RedisClient } from "../Utils/RedisConfig";
import Homepage from "../AdminModels/HomePageModel";
import ProductType from "../Models/ProductTypeModel";
import HomepageSections from "../Models/HomepageOffersModel";
import { selectedItems } from "../Utils/commonUtils";
import { HOMEPAGE_OFFER_PRODUCT_LIMIT } from "../Utils/homepageOfferStyles";


export const getHomePageContent: RequestHandler = async (req, res) => {
  try {
    // Run independent queries concurrently and return plain JS objects.
    const [
      specialOfferData,
      homePageSections,
      banners,
      // categories,
      productTypes,
    ] = await Promise.all([
      // An offer may hold any number of products; only the first few belong on
      // the homepage, so the array is sliced *before* populating — that keeps
      // the admin's drag-and-drop order intact and the payload small.
      // `$ne: false` rather than `true`: offers predating `showInHomepage`
      // have no value stored and must stay visible.
      HomepageSections.find({ showInHomepage: { $ne: false } })
        .slice("products", HOMEPAGE_OFFER_PRODUCT_LIMIT)
        .populate({
          path: "products",
          model: "Product",
          select: selectedItems,
        })
        .sort({ order: 1 })
        .lean(),
      // Populated here rather than left as ids. The storefront renders every
      // section's product strip in the first pass, and the ids alone forced it
      // to follow up with one `/homepage/single/:id` request per section --
      // eight more round trips, in a tier that could not start until this
      // response landed. Populating costs one extra `$in` lookup on Product
      // (already indexed by `_id`) and removes that whole tier.
      Homepage.find()
        .sort({ order: 1 })
        .populate({
          path: "products",
          model: "Product",
          select: selectedItems,
        })
        .lean(),
      Banner.find().lean(),
      // Category.find({ categoryType: "product" })
      //   .select("name slug id imageUrl")
      //   .lean(),
      ProductType.find({}).select("id name slug imageUrl banner").lean(),
    ]);

    /* await RedisClient.set(
      "homepageContent",
      JSON.stringify({
        banners,
        homeProducts,
        categories,
        comboProducts,
        offerProducts,
      })
    ); */

    res.status(200).json({
      status: true,
      message: "Home page content retrieved",
      results: {
        banners,
        // homeProducts,
        // categories,
        // comboProducts,
        specialOfferData,
        homePageSections,
        productTypes,
      },
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get home content", error: error.message });
  }
};
