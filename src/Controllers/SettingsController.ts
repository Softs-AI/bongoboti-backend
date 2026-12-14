import ShopSettings from "../AdminModels/ShopSettingsModel";
import Setting, { ISetting } from "../Models/SettingsModel";

export const InitializeSetting = async () => {
  const settingData = await Setting.find({});
  if (settingData.length <= 0) {
    await CreateNewSetting();
    console.log("Setting Initialize Successfully");
  } else {
    const newSettingData: ISetting = {
      productSerial: settingData[0]?.productSerial,
      orderSerial: settingData[0]?.orderSerial ?? 1,
      blogSerial: settingData[0]?.blogSerial ?? 1,
      brandSerial: settingData[0]?.brandSerial ?? 1,
      categorySerial: settingData[0]?.categorySerial ?? 1,
      subCategorySerial: settingData[0]?.categorySerial ?? 1,
      occasionSerial: settingData[0]?.categorySerial ?? 1,
      fabricSerial: settingData[0]?.categorySerial ?? 1,
    };
    await UpdateSetting({ id: settingData[0]._id, data: newSettingData });
  }
};

export const CreateNewSetting = async () => {
  const settingData: ISetting = {
    productSerial: 1,
    orderSerial: 1,
    blogSerial: 1,
    brandSerial: 1,
    categorySerial: 1,
    subCategorySerial: 1,
    occasionSerial: 1,
    fabricSerial: 1,
  };
  const newSetting = new Setting(settingData);
  try {
    await newSetting.save();
    return true;
  } catch (error) {
    return false;
  }
};

type UpdateSetting = {
  id: string;
  data: ISetting;
};

export const UpdateSetting = async (updateData: UpdateSetting) => {
  try {
    await Setting.findByIdAndUpdate(
      updateData.id,
      { ...updateData.data },
      { new: true }
    );
    return true;
  } catch (error) {
    return false;
  }
};

export const GetOrderSerial = async () => {
  const orderSerial = await Setting.find({});

  if (orderSerial) {
    return orderSerial[0].orderSerial;
  } else {
    return -1;
  }
};

export const GetBlogSerial = async () => {
  const blogSerial = await Setting.find({});

  if (blogSerial) {
    return blogSerial[0].blogSerial;
  } else {
    return -1;
  }
};

export const GetBrandSerial = async () => {
  const brandSerial = await Setting.find({});

  if (brandSerial) {
    return brandSerial[0].brandSerial;
  } else {
    return -1;
  }
};

export const GetOccasionSerial = async () => {
  const occasionSerial = await Setting.find({});

  if (occasionSerial) {
    return occasionSerial[0].occasionSerial;
  } else {
    return -1;
  }
};

export const GetFabricSerial = async () => {
  const fabricSerial = await Setting.find({});

  if (fabricSerial) {
    return fabricSerial[0].fabricSerial;
  } else {
    return -1;
  }
};

export const IncreaseOccasionSerial = async () => {
  const data = await Setting.find({});

  const id = data[0]._id;
  const updatedSerial = data[0].occasionSerial + 1;

  await Setting.updateOne(
    { _id: id },
    {
      $set: {
        occasionSerial: updatedSerial,
      },
    }
  );
};

export const IncreaseFabricSerial = async () => {
  const data = await Setting.find({});

  const id = data[0]._id;
  const updatedSerial = data[0].fabricSerial + 1;

  await Setting.updateOne(
    { _id: id },
    {
      $set: {
        fabricSerial: updatedSerial,
      },
    }
  );
};

export const GetCategorySerial = async () => {
  const categorySerial = await Setting.find({});

  if (categorySerial) {
    return categorySerial[0].categorySerial;
  } else {
    return -1;
  }
};

export const GetSubCategorySerial = async () => {
  const subCategorySerial = await Setting.find({});

  if (subCategorySerial) {
    return subCategorySerial[0].subCategorySerial;
  } else {
    return -1;
  }
};

export const IncreaseOrderSerial = async () => {
  const data = await Setting.find({});

  const id = data[0]._id;
  const updatedSerial = data[0].orderSerial + 1;

  await Setting.updateOne(
    { _id: id },
    {
      $set: {
        orderSerial: updatedSerial,
      },
    }
  );
};

export const IncreaseOrderSerialManually = async (count: number) => {
  const data = await Setting.find({});

  const id = data[0]._id;
  const updatedSerial = count + 1;

  await Setting.updateOne(
    { _id: id },
    {
      $set: {
        orderSerial: updatedSerial,
      },
    }
  );
};

export const IncreaseBlogSerial = async () => {
  const data = await Setting.find({});

  const id = data[0]._id;
  const updatedSerial = data[0].blogSerial + 1;

  await Setting.updateOne(
    { _id: id },
    {
      $set: {
        blogSerial: updatedSerial,
      },
    }
  );
};

export const IncreaseBrandSerial = async () => {
  const data = await Setting.find({});

  const id = data[0]._id;
  const updatedSerial = data[0].brandSerial + 1;

  await Setting.updateOne(
    { _id: id },
    {
      $set: {
        brandSerial: updatedSerial,
      },
    }
  );
};
export const IncreaseCategorySerial = async () => {
  const data = await Setting.find({});

  const id = data[0]._id;
  const updatedSerial = data[0].categorySerial + 1;

  await Setting.updateOne(
    { _id: id },
    {
      $set: {
        categorySerial: updatedSerial,
      },
    }
  );
};

export const IncreaseSubCategorySerial = async () => {
  const data = await Setting.find({});

  const id = data[0]._id;
  const updatedSerial = data[0].subCategorySerial + 1;

  await Setting.updateOne(
    { _id: id },
    {
      $set: {
        subCategorySerial: updatedSerial,
      },
    }
  );
};

export const resetOrderSerial = async (value?: number) => {
  const data = await Setting.find({});

  const id = data[0]._id;
  const updatedSerial = value;

  await Setting.updateOne(
    { _id: id },
    {
      $set: {
        orderSerial: updatedSerial,
      },
    }
  );
};

export const GetProductSerial = async () => {
  const productSerial = await Setting.find({});

  if (productSerial) {
    return productSerial[0].productSerial;
  } else {
    return -1;
  }
};

export const IncreaseProductSerial = async () => {
  const data = await Setting.find({});

  const id = data[0]._id;
  const updatedSerial = data[0].productSerial + 1;

  await Setting.updateOne(
    { _id: id },
    {
      $set: {
        productSerial: updatedSerial,
      },
    }
  );
};
export const resetProductSerial = async (value?: number) => {
  const data = await Setting.find({});

  const id = data[0]._id;
  const updatedSerial = value;

  await Setting.updateOne(
    { _id: id },
    {
      $set: {
        productSerial: updatedSerial,
      },
    }
  );
};

export const InitializeShopSettings = async (): Promise<void> => {
  try {
    const existingSettings = await ShopSettings.findOne();

    if (!existingSettings) {
      await ShopSettings.create(defaultSettings);
      console.log(
        "✅ Shop settings initialized successfully with default values."
      );
      return;
    }
    console.log("🔄 Existing shop settings verified and updated if needed.");
  } catch (error) {
    console.error("❌ Failed to initialize shop settings:", error);
  }
};

export const defaultSettings = {
  logoUrl: "123",
  logoAltText: "Default Logo",
  footerLogoUrl: "123",
  footerLogoAltText: "Footer Logo",
  footerSloganText: "Welcome to our store!",
  upperNavbarScrollText: ["Free Delivery on Orders Over 1000৳"],
  isFreeDeliveryOn: false,
  deliveryCharges: [
    { label: "Inside Dhaka", amount: 60 },
    { label: "Outside Dhaka", amount: 120 },
  ],
  facebook: "",
  messenger: "",
  instagram: "",
  twitter: "",
  youtube: "",
  linkedin: "",
  tiktok: "",
  address: "Dhaka, Bangladesh",
  phoneNumber: "+8801000000000",
  email: "info@bongoboti.com",
  whatsAppNumber: "+8801000000000",

  // GTM & verification
  gtmIds: [],
  googleTagManagerIds: [],
  facebookDomainVerification: "",
  googleSiteVerification: "",

  // Meta data defaults
  metaTitle: "Bongoboti — Dhakai, Tangail & Benarasi Sarees in Bangladesh",
  metaDescription:
    "Bongoboti is an online saree shop in Bangladesh offering authentic Dhakai Jamdani, Tangail and Benarasi sarees with delivery across the country.",
  metaKeywords: [
    "saree Bangladesh",
    "Dhakai Jamdani saree",
    "Tangail saree",
    "Benarasi saree",
    "online saree shop",
    "Bongoboti",
  ],
  openGraphImages: [],
  openGraphUrl: "https://bongoboti.com",
  openGraphSiteName: "Bongoboti",
};
