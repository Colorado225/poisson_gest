import { Pool } from "@neondatabase/serverless";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

export async function getAuthSession() {
  return null;
}

export async function validateNeonAuthToken(token: string) {
  try {
    const payload = JSON.parse(
      Buffer.from(token.split(".")[1], "base64").toString(),
    );
    return {
      userId: payload.sub,
      email: payload.email,
      role: payload.role,
    };
  } catch (error) {
    console.error("Token validation error:", error);
    return null;
  }
}

export const NEON_AUTH_BASE_URL = process.env.NEON_AUTH_BASE_URL;
export const NEON_AUTH_JWKS_URL = process.env.NEON_AUTH_JWKS_URL;
