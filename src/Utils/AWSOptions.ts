import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { S3_ACCESS_KEY, S3_REGION, S3_SECRET_KEY } from "../Config";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export const s3Config = new S3Client({
  region: S3_REGION,
  credentials: {
    accessKeyId: S3_ACCESS_KEY,
    secretAccessKey: S3_SECRET_KEY,
  },
});

export const getImageAccessUrl = async (bucketName: string, key: string) => {
  const command = new GetObjectCommand({
    Bucket: bucketName,
    Key: key,
  });
  const url = await getSignedUrl(s3Config, command);
  return url;
};
