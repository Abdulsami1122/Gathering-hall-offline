import { config } from "dotenv";
import path from "node:path";
import fs from "node:fs";
import { z } from "zod";

// Load backend-local environment variables.
const envCandidates = [
  path.resolve(process.cwd(), ".env.local"),
  path.resolve(process.cwd(), ".env"),
];

for (const envPath of envCandidates) {
  if (fs.existsSync(envPath)) {
    config({ path: envPath });
    break;
  }
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(5000),
  DATABASE_URL: z.string().startsWith("file:").default("file:./prisma/local.db"),
  JWT_SECRET: z.string().min(64),
  JWT_REFRESH_SECRET: z.string().min(64),
  CORS_ORIGINS: z.string().default("http://127.0.0.1:3000,http://localhost:3000"),
});

export const env = envSchema.parse(process.env);
