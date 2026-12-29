import app from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./config/prisma.js";

const PORT = env.PORT;

async function bootstrap() {
  console.log("\n==================================================");
  console.log(" Chamkani Gathering Hall — Backend Server");
  console.log("==================================================");

  await prisma.$connect();
  await prisma.$queryRaw`SELECT 1`;
  console.log("✓ Local SQLite database connected");

  const server = app.listen(PORT, "127.0.0.1", () => {
    console.log(`✓ Server running: http://127.0.0.1:${PORT}`);
    console.log(`✓ Health endpoint: http://localhost:${PORT}/api/health`);
    console.log(`✓ Allowed origins: ${env.CORS_ORIGINS}`);
    console.log(`✓ Environment: ${env.NODE_ENV}\n`);
  });

  // Graceful Shutdown
  const shutdown = async (signal: string) => {
    console.log(`\nReceived ${signal}. Shutting down gracefully...`);
    server.close(async () => {
      void prisma.$disconnect().then(() => process.exit(0));
    });

    setTimeout(() => {
      console.error("Forcing shutdown after timeout.");
      process.exit(1);
    }, 10000);
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

bootstrap().catch((err) => {
  console.error("Fatal error during server startup:", err);
  process.exit(1);
});
