import { lineProfit } from "./OrderProfit";
import { OrderType, OrderedProductType } from "../Models/OrderModel";
export const calculateCategoryAndBrandQuantities = (orders: OrderType[]) => {
  const categoryQuantities: any = {};
  const brandQuantities: any = {};
  const statusQuantities: any = {};
  const sourceQuantities: any = {}; // To track quantities based on createdFrom
  const customerSourceQuantities: any = {}; // Track quantities based on customerSource

  orders.forEach((order: OrderType) => {
    const { orderStatus, products, createdFrom, totalAmount, customerSource } =
      order;

    // Initialize status if not exists
    if (!statusQuantities[orderStatus]) {
      statusQuantities[orderStatus] = {
        count: 0,
        totalAmount: 0,
      };
    }

    // Increment count and total amount for the status
    statusQuantities[orderStatus].count += 1;
    statusQuantities[orderStatus].totalAmount += totalAmount;

    // Initialize createdFrom if not exists
    if (!sourceQuantities[createdFrom]) {
      sourceQuantities[createdFrom] = {
        count: 0,
        totalAmount: 0,
      };
    }

    // Increment count and total amount for the createdFrom
    sourceQuantities[createdFrom].count += 1;
    sourceQuantities[createdFrom].totalAmount += totalAmount;

    // Initialize customerSource if not exists
    if (!customerSourceQuantities[customerSource]) {
      customerSourceQuantities[customerSource] = {
        count: 0,
        totalAmount: 0,
      };
    }

    // Increment count and total amount for the customerSource
    customerSourceQuantities[customerSource].count += 1;
    customerSourceQuantities[customerSource].totalAmount += totalAmount;

    products.forEach((product: OrderedProductType) => {
      const { category, quantity, brand } = product;

      // Calculate categories quantities
      if (!categoryQuantities[category]) {
        categoryQuantities[category] = 0;
      }
      categoryQuantities[category] += quantity;

      // Calculate brand quantities
      if (!brandQuantities[brand]) {
        brandQuantities[brand] = 0;
      }
      brandQuantities[brand] += quantity;
    });
  });

  const categoriesResultArray = Object.keys(categoryQuantities).map(
    (category) => ({
      category,
      quantity: categoryQuantities[category],
    })
  );

  const brandsResultArray = Object.keys(brandQuantities).map((brand) => ({
    brand,
    quantity: brandQuantities[brand],
  }));

  const statusResultArray = Object.keys(statusQuantities).map((status) => ({
    status,
    totalCount: statusQuantities[status].count,
    totalAmount: statusQuantities[status].totalAmount,
  }));

  const sourceResultArray = Object.keys(sourceQuantities).map((source) => ({
    source,
    totalCount: sourceQuantities[source].count,
    totalAmount: sourceQuantities[source].totalAmount,
  }));

  const customerSourceResultArray = Object.keys(customerSourceQuantities).map(
    (source) => ({
      source,
      totalCount: customerSourceQuantities[source].count,
      totalAmount: customerSourceQuantities[source].totalAmount,
    })
  );

  return {
    categories: categoriesResultArray,
    brands: brandsResultArray,
    status: statusResultArray,
    sources: sourceResultArray,
    customerSources: customerSourceResultArray, // New customerSource result added
  };
};

export const calculateProductMetrics = (
  orders: OrderType[],
  productId?: string
) => {
  const productQuantities: any = {};

  orders.forEach((order) => {
    order.products.forEach((product) => {
      const {
        productId: currentProductId,
        name,
        size,
        image,
        price,
        discountPrice,
        buyingPrice,
        quantity,
        category,
      } = product;

      // If productId is provided, filter only that specific product
      if (productId && currentProductId !== productId) return;

      if (!productQuantities[currentProductId]) {
        productQuantities[currentProductId] = {
          productId: currentProductId,
          name,
          size,
          image,
          category,
          totalQuantity: 0,
          totalRevenue: 0,
          totalDiscountedRevenue: 0,
          totalProfit: 0,
        };
      }

      // Update total quantity sold
      productQuantities[currentProductId].totalQuantity += quantity;

      // Calculate total revenue without discount
      productQuantities[currentProductId].totalRevenue += price * quantity;

      // Calculate total revenue with discount
      productQuantities[currentProductId].totalDiscountedRevenue +=
        discountPrice * quantity;

      // Calculate total profit
      productQuantities[currentProductId].totalProfit +=
        lineProfit(order, product);
    });
  });

  return Object.values(productQuantities).sort(
    (a: any, b: any) => b.totalQuantity - a.totalQuantity
  );
};

// calculateProductMetrics keys by productId alone, so every size of a product
// collapses into one row. The single-product view needs them apart.
export const calculateProductSizeBreakdown = (
  orders: OrderType[],
  productId: string
) => {
  const sizeMetrics: any = {};

  orders.forEach((order) => {
    order.products.forEach((product) => {
      const {
        productId: currentProductId,
        size,
        price,
        discountPrice,
        buyingPrice,
        quantity,
      } = product;

      if (currentProductId !== productId) return;

      const key = size || "-";
      if (!sizeMetrics[key]) {
        sizeMetrics[key] = {
          size: key,
          totalQuantity: 0,
          totalRevenue: 0,
          totalDiscountedRevenue: 0,
          totalProfit: 0,
        };
      }

      sizeMetrics[key].totalQuantity += quantity;
      sizeMetrics[key].totalRevenue += price * quantity;
      sizeMetrics[key].totalDiscountedRevenue += discountPrice * quantity;
      sizeMetrics[key].totalProfit +=
        lineProfit(order, product);
    });
  });

  return Object.values(sizeMetrics).sort(
    (a: any, b: any) => b.totalQuantity - a.totalQuantity
  );
};

export const calculateProductMetricsGroupByCategory = (
  orders: OrderType[],
  productId?: string
) => {
  const categoryMetrics: any = {};

  orders.forEach((order) => {
    order.products.forEach((product) => {
      const {
        productId: currentProductId,
        name,
        price,
        discountPrice,
        buyingPrice,
        quantity,
        category,
        size,
        image,
      } = product;

      // If productId is provided, filter only that specific product
      if (productId && currentProductId !== productId) return;

      if (!categoryMetrics[category]) {
        categoryMetrics[category] = {
          categoryName: category,
          totalCount: 0,
          totalRevenue: 0,
          totalDiscountedRevenue: 0,
          totalProfit: 0,
          products: {},
        };
      }

      const revenue = price * quantity;
      const discountedRevenue = discountPrice * quantity;
      const profit = lineProfit(order, product);

      // Update category totals
      categoryMetrics[category].totalCount += quantity;
      categoryMetrics[category].totalRevenue += revenue;
      categoryMetrics[category].totalDiscountedRevenue += discountedRevenue;
      categoryMetrics[category].totalProfit += profit;

      // Aggregate products by name, size, and productId
      const productKey = `${name}_${size}_${currentProductId}`;
      if (!categoryMetrics[category].products[productKey]) {
        categoryMetrics[category].products[productKey] = {
          productId: currentProductId,
          name,
          size,
          totalQuantity: 0,
          totalRevenue: 0,
          totalDiscountedRevenue: 0,
          totalProfit: 0,
          price: discountPrice,
          image,
        };
      }

      const entry = categoryMetrics[category].products[productKey];
      entry.totalQuantity += quantity;
      entry.totalRevenue += revenue;
      entry.totalDiscountedRevenue += discountedRevenue;
      entry.totalProfit += profit;
      // Optionally, update price and image if needed (e.g., last seen)
      entry.price = discountPrice;
      entry.image = image;
    });
  });

  // Best sellers first, both within a category and across categories.
  const result = Object.values(categoryMetrics)
    .map((cat: any) => ({
      category: cat.categoryName,
      totalQuantity: cat.totalCount,
      totalRevenue: cat.totalRevenue,
      totalDiscountedRevenue: cat.totalDiscountedRevenue,
      totalProfit: cat.totalProfit,
      products: Object.values(cat.products).sort(
        (a: any, b: any) => b.totalQuantity - a.totalQuantity
      ),
    }))
    .sort((a, b) => b.totalQuantity - a.totalQuantity);

  return result;
};
