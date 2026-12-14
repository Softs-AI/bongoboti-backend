import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import { fakeData, fakeDataType } from "../newProduct";
import { GetProductSerial, IncreaseProductSerial } from "./SettingsController";
import Product from "../Models/ProductsModel";

export const productBulkEntryController: RequestHandler = async (req, res) => {
  try {
    const fakeArray = [];
    for (let i = 0; i < fakeData?.length; i++) {
      const initialProductNo = await GetProductSerial();
      const convertedProducts = convertToProductSchemaFormat(fakeData[i]);
      const { id, ...restConvertedProducts } = convertedProducts;
      const updatedId = `GMK-P0${initialProductNo}`;
      const isProductExist = await Product.findOne({
        id: updatedId,
      });

      if (isProductExist) {
        return res
          .status(201)
          .json({ message: "Product is already in list with this id" });
      }

      // Create a new product instance
      const newProduct = new Product({
        ...restConvertedProducts,
        id: updatedId,
      });

      // Save the new product to the database
      await newProduct.save();
      await IncreaseProductSerial();

      fakeArray.push(newProduct);
    }
    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Bulk entry products retrieved successfully",
      result: fakeArray,
    });
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

export function convertToProductSchemaFormat(item: fakeDataType) {
  const name = `${item.BRAND} ${item.Name}`;
  const brand = item.BRAND;
  const size = "Free size";
  const price = parseFloat(item.PRICE);
  const buyingPrice = price - 400; // adjust as needed
  const slug = slugify(name);

  return {
    id: `${slug}-1`,
    productWiseSerial: 1,
    categoryWiseSerial: 1,
    brandWiseSerial: 1,
    slug,
    name,
    size,
    buyingPrice,
    price: price + 200,
    discountPrice: price,
    mainImageUrl: "https://example.com/image.jpg",
    video: "",
    images: [],
    reviewImages: [],
    brand,
    brandSlug: item.brandSlug,
    brandId: item.brandId,
    productCategory: item.productCategory,
    categorySlug: item.categorySlug,
    categoryId: item.categoryId,
    subCategory: undefined,
    subCategorySlug: undefined,
    subCategoryId: undefined,
    ingredients: "",
    occasion: [],
    fabric: [],
    productType: "saree",
    origin: "",
    totalSold: 0,
    isFeatured: false,
    isTopSelling: false,
    isCombo: false,
    isOnSale: false,
    isNewArrival: false,
    isBestSeller: false,
    isAvailableInLandingPage: false,
    details: "Product details go here.",
    productDescription: "Product details go here.",
    howToUse: "",
    banglaDescription: "স্কিন উজ্জ্বল করতে সহায়ক অ্যামপুল।",
    availableQuantity: parseInt(item.QUANTITY),
    isAvailable: parseInt(item.QUANTITY) > 0,
    rating: 0,
    showInHome: false,
    linkedProduct: null,
    relatedProducts: [],
    metaTitle: name,
    metaDescription: item.Name,
    keywords: "",
    mainImageAlt: name,
    imageOneAlt: name,
    imageTwoAlt: "",
    imageThreeAlt: "",
  };
}

// Utility function
function slugify(text: string): string {
  return text
    .toString()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\w\-]+/g, "")
    .replace(/\-\-+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "");
}
