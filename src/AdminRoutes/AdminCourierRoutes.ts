import { Router } from "express";
import {
  addNewCourier,
  adminDeleteCourier,
  adminUpdateSingleCourier,
  getAllCouriers,
} from "../AdminControllers/AdminCourierController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
import { addNewOrderInPathao } from "../AdminControllers/PathaoBookingApis";
import { addNewOrderInSteadfast } from "../AdminControllers/AdminSteadfastBookingApis";
import {
  addNewOrderInRedx,
  calculateRedxCharge,
  getRedxAreas,
  getRedxParcelInfo,
  getRedxPickupStores,
} from "../AdminControllers/AdminRedxBookingApis";
import {
  addNewOrderInCarrybee,
  getCarrybeeAreas,
  getCarrybeeCities,
  getCarrybeeParcelInfo,
  getCarrybeeStores,
  getCarrybeeZones,
  resolveCarrybeeAddress,
  searchCarrybeeAreas,
} from "../AdminControllers/AdminCarrybeeBookingApis";
const router = Router();

router.get("/get-all", TokenVerify, AdminVerify, getAllCouriers);
router.post("/add-new", TokenVerify, AdminVerify, addNewCourier);
router.patch(
  "/update/:courierId",
  TokenVerify,
  AdminVerify,
  adminUpdateSingleCourier
);
router.delete(
  "/delete/:courierId",
  TokenVerify,
  AdminVerify,
  adminDeleteCourier
);
router.post(
  "/parcel/add-new-on-pathao",
  TokenVerify,
  AdminVerify,
  addNewOrderInPathao,
);
router.post(
  "/parcel/add-new-on-steadfast",
  TokenVerify,
  AdminVerify,
  addNewOrderInSteadfast,
);
router.post(
  "/parcel/add-new-on-redx",
  TokenVerify,
  AdminVerify,
  addNewOrderInRedx,
);
router.get("/redx/areas", TokenVerify, AdminVerify, getRedxAreas);
router.get("/redx/pickup-stores", TokenVerify, AdminVerify, getRedxPickupStores);
router.get("/redx/charge", TokenVerify, AdminVerify, calculateRedxCharge);
router.post(
  "/parcel/add-new-on-carrybee",
  TokenVerify,
  AdminVerify,
  addNewOrderInCarrybee,
);
router.get("/carrybee/cities", TokenVerify, AdminVerify, getCarrybeeCities);
router.get(
  "/carrybee/cities/:cityId/zones",
  TokenVerify,
  AdminVerify,
  getCarrybeeZones,
);
router.get(
  "/carrybee/cities/:cityId/zones/:zoneId/areas",
  TokenVerify,
  AdminVerify,
  getCarrybeeAreas,
);
router.get(
  "/carrybee/area-suggestion",
  TokenVerify,
  AdminVerify,
  searchCarrybeeAreas,
);
router.post(
  "/carrybee/address-details",
  TokenVerify,
  AdminVerify,
  resolveCarrybeeAddress,
);
router.get("/carrybee/stores", TokenVerify, AdminVerify, getCarrybeeStores);
router.get(
  "/carrybee/parcel/:consignmentId",
  TokenVerify,
  AdminVerify,
  getCarrybeeParcelInfo,
);
router.get(
  "/redx/parcel/:trackingId",
  TokenVerify,
  AdminVerify,
  getRedxParcelInfo,
);

export default router;
