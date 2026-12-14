import { Router } from "express";
import {
  deleteProductImageFromAws,
  getAllFoldersAndFiles,
  getProductFiles,
  uploadOtherImageOnAws,
  uploadProductImageOnAws,
  uploadVideoOnAws,
} from "../AdminControllers/AwsImageUploadController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();
router.post("/upload-one", TokenVerify, AdminVerify, uploadProductImageOnAws);
router.post("/upload-others", TokenVerify, AdminVerify, uploadOtherImageOnAws);
router.post("/upload-video", TokenVerify, AdminVerify, uploadVideoOnAws);
router.post("/delete", TokenVerify, AdminVerify, deleteProductImageFromAws);
router.get("/list-all", TokenVerify, AdminVerify, getAllFoldersAndFiles);
router.get("/get-files/:folderName", TokenVerify, AdminVerify, getProductFiles);

export default router;
