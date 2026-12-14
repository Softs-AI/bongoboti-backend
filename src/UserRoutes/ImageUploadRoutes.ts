import { Router } from "express";
import { uploadOtherImageOnAws } from "../AdminControllers/AwsImageUploadController";
const router = Router();
router.post("/upload-others", uploadOtherImageOnAws);

export default router;
