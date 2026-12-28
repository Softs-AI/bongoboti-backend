import {
  DeleteObjectCommand,
  ListObjectsV2Command,
  ListObjectsV2CommandInput,
  ListObjectsV2CommandOutput,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { s3Config } from "../Utils/AWSOptions";
import { S3_BUCKET } from "../Config";

interface S3File {
  Key: string;
  Size: number;
  LastModified: Date | string;
  type: "image" | "video" | "audio" | "gif" | "pdf" | "other";
}

export interface S3FolderAndFilesResponse {
  success: boolean;
  folders: string[];
  files: S3File[];
  totalFolders: number;
  totalFiles: number;
}

export const uploadProductImageOnAws = async (req: any, res: any) => {
  const { filename, contentType } = req.body;
  const timestamp = Date.now();

  const key = `products/${timestamp}`;

  const command = new PutObjectCommand({
    Bucket: S3_BUCKET,
    Key: key,
    ContentType: contentType,
  });

  try {
    const url = await getSignedUrl(s3Config, command);
    res.status(200).json({ signed_url: url, key: key });
  } catch (error) {
    if (error) return res.status(400).json({ success: false, error });
  }
};

export const uploadOtherImageOnAws = async (req: any, res: any) => {
  const { filename, contentType } = req.body;
  const timestamp = Date.now();

  const key = `others/${timestamp}`;

  const command = new PutObjectCommand({
    Bucket: S3_BUCKET,
    Key: key,
    ContentType: contentType,
  });

  try {
    const url = await getSignedUrl(s3Config, command);
    res.status(200).json({ signed_url: url, key: key });
  } catch (error) {
    if (error) return res.status(400).json({ success: false, error });
  }
};

export const uploadVideoOnAws = async (req: any, res: any) => {
  const { filename, contentType } = req.body;
  const timestamp = Date.now();

  const key = `videos/${timestamp}`;

  const command = new PutObjectCommand({
    Bucket: S3_BUCKET,
    Key: key,
    ContentType: contentType,
  });

  try {
    const url = await getSignedUrl(s3Config, command);
    res.status(200).json({ signed_url: url, key: key });
  } catch (error) {
    if (error) return res.status(400).json({ success: false, error });
  }
};

/** Roles that manage images; the others may only remove their own picture. */
const IMAGE_ROLES = ["super-admin", "admin", "manager", "content-manager"];

export const deleteProductImageFromAws = async (req: any, res: any) => {
  const { key, user } = req.body;
  if (!IMAGE_ROLES.includes(user?.role) && (!key || key !== user?.profilePicture)) {
    return res
      .status(403)
      .json({ success: false, message: "You can only delete your own picture" });
  }
  const command = new DeleteObjectCommand({
    Bucket: S3_BUCKET,
    Key: key,
  });

  try {
    await s3Config.send(command);
    res
      .status(200)
      .json({ success: true, message: "Object deleted successfully" });
  } catch (error) {
    console.error("Error deleting object:", error);
    res.status(500).json({ success: false, error: "Failed to delete object" });
  }
};

const BAD_CREDENTIALS = ["InvalidAccessKeyId", "SignatureDoesNotMatch"];

const describeS3Error = (error: any, fallback: string) =>
  BAD_CREDENTIALS.includes(error?.name)
    ? "AWS S3 rejected the access key. Check S3_ACCESS_KEY and S3_SECRET_KEY on the server."
    : fallback;

// ---------- RECURSIVE FETCH ----------
const listAllObjectsRecursive = async (
  prefix: string = ""
): Promise<NonNullable<ListObjectsV2CommandOutput["Contents"]>> => {
  let continuationToken: string | undefined = undefined;

  let allObjects: NonNullable<ListObjectsV2CommandOutput["Contents"]> = [];

  do {
    const params: ListObjectsV2CommandInput = {
      Bucket: S3_BUCKET,
      Prefix: prefix,
      ContinuationToken: continuationToken,
      Delimiter: "/", // Helps interpret folder structure
    };

    const command: ListObjectsV2Command = new ListObjectsV2Command(params);

    const response: ListObjectsV2CommandOutput = await s3Config.send(command);

    if (response.Contents) {
      allObjects = [...allObjects, ...response.Contents];
    }

    continuationToken = response.NextContinuationToken;
  } while (continuationToken);

  return allObjects;
};

// ---------- CONTROLLER: Get All Folders + Files ----------

export const getAllFoldersAndFiles = async (req: any, res: any) => {
  try {
    const params: ListObjectsV2CommandInput = {
      Bucket: S3_BUCKET,
      Delimiter: "/", // <-- IMPORTANT
      Prefix: "", // root
    };

    const command = new ListObjectsV2Command(params);
    const response: ListObjectsV2CommandOutput = await s3Config.send(command);

    // FOLDERS COME FROM CommonPrefixes
    const folders = (response.CommonPrefixes || []).map(
      (prefix) => prefix.Prefix || ""
    );

    // FILES COME FROM Contents
    // File type regex patterns
    const IMAGE_EXT = /\.(jpg|jpeg|png|webp)$/i;
    const VIDEO_EXT = /\.(mp4|mov|avi|webm)$/i;
    const AUDIO_EXT = /\.(mp3|wav|aac)$/i;
    const GIF_EXT = /\.(gif)$/i;
    const PDF_EXT = /\.(pdf)$/i;

    const files: S3File[] = (response.Contents || [])
      .filter((obj) => obj.Key && !obj.Key.endsWith("/"))
      .map((obj) => {
        const key = obj.Key!;
        let type: S3File["type"] = "other";

        if (IMAGE_EXT.test(key)) type = "image";
        else if (VIDEO_EXT.test(key)) type = "video";
        else if (AUDIO_EXT.test(key)) type = "audio";
        else if (GIF_EXT.test(key)) type = "gif";
        else if (PDF_EXT.test(key)) type = "pdf";

        return {
          Key: key,
          Size: obj.Size ?? 0,
          LastModified: obj.LastModified ?? new Date(),
          type,
        };
      });

    res.json({
      success: true,
      folders,
      files,
      totalFolders: folders.length,
      totalFiles: files.length,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({
      success: false,
      message: describeS3Error(err, "Failed to list objects"),
    });
  }
};

export const getProductFiles = async (req: any, res: any) => {
  const { folderName } = req.params;

  try {
    const params: ListObjectsV2CommandInput = {
      Bucket: S3_BUCKET,
      Prefix: folderName,
    };

    const command = new ListObjectsV2Command(params);
    const response: ListObjectsV2CommandOutput = await s3Config.send(command);

    if (!response.Contents) {
      return res.status(200).json({
        success: true,
        files: [],
        totalFiles: 0,
      });
    }

    // File type regex patterns
    const IMAGE_EXT = /\.(jpg|jpeg|png|webp)$/i;
    const VIDEO_EXT = /\.(mp4|mov|avi|webm)$/i;
    const AUDIO_EXT = /\.(mp3|wav|aac)$/i;
    const GIF_EXT = /\.(gif)$/i;
    const PDF_EXT = /\.(pdf)$/i;

    const files: S3File[] = response.Contents.map((obj) => {
      const key = obj.Key!;
      let type: S3File["type"] = "other";

      if (IMAGE_EXT.test(key)) type = "image";
      else if (VIDEO_EXT.test(key)) type = "video";
      else if (AUDIO_EXT.test(key)) type = "audio";
      else if (GIF_EXT.test(key)) type = "gif";
      else if (PDF_EXT.test(key)) type = "pdf";

      return {
        Key: key,
        Size: obj.Size ?? 0,
        LastModified: obj.LastModified ?? new Date(),
        type,
      };
    });

    res.status(200).json({
      success: true,
      files,
      totalFiles: files.length,
    });
  } catch (error) {
    console.error("Error loading S3 files:", error);
    res.status(500).json({
      success: false,
      message: describeS3Error(error, "Failed to load files from S3 folder"),
    });
  }
};
