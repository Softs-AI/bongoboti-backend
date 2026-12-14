// Signing secret comes from the environment (JWT_SECRET_KEY). Resolved lazily so
// dotenv has already run, and there is deliberately no fallback value: a missing
// secret must stop the server rather than sign tokens with a public default.
const getJwtSecret = (): string => {
  const secret = process.env.JWT_SECRET_KEY;
  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET_KEY is not set (min 32 characters)");
  }
  return secret;
};
const JWT_SECRET_KEY_TOKEN_EXPIRED = "2592000000ms";
const ADMIN_JWT_SECRET_KEY_TOKEN_EXPIRED = "86400000ms";

import jwt from "jsonwebtoken";

// import { JWT_SECRET_KEY, JWT_SECRET_KEY_TOKEN_EXPIRED } from "../Config";

export const generateJWTToken = async (_id: string): Promise<string> => {
  return jwt.sign({ _id: _id }, getJwtSecret(), {
    algorithm: "HS256",
    expiresIn: JWT_SECRET_KEY_TOKEN_EXPIRED,
  });
};

export interface AdminTokenPayload {
  _id: string;
  sessionId?: string;
  iat?: number;
  exp?: number;
}

export const generateAdminJWTToken = async (
  _id: string,
  sessionId: string
): Promise<string> => {
  return jwt.sign({ _id, sessionId }, getJwtSecret(), {
    algorithm: "HS256",
    expiresIn: ADMIN_JWT_SECRET_KEY_TOKEN_EXPIRED,
  });
};

export const verifyToken = async (
  token: string
): Promise<AdminTokenPayload> => {
  return jwt.verify(token, getJwtSecret()) as AdminTokenPayload;
};
