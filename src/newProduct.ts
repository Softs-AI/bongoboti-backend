export interface fakeDataType {
  productType?: string;
  "SL NO:": string;
  BRAND: string;
  Name: string;
  "ML/GR": string;
  QUANTITY: string;
  PRICE: string;
  brandSlug: string;
  brandId: string;
  productCategory: string;
  categorySlug: string;
  categoryId: string;
  DESCRIPTION: string;
}

export const fakeData: fakeDataType[] = [
  {
    "SL NO:": "12",
    BRAND: "Tenzero",
    Name: "perfect cover bb cream",
    "ML/GR": "50",
    QUANTITY: "276",
    PRICE: "425",
    brandSlug: "tenzero",
    brandId: "88",
    productCategory: "Ampoule",
    categorySlug: "ampoule",
    categoryId: "1",

    DESCRIPTION: "PERFECT COVER BB CREAM",
  },
];
