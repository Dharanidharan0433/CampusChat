import http from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './lib/prisma.js';
import { attachSocketServer } from './socket/index.js';

const app = createApp();
const server = http.createServer(app);
const io = attachSocketServer(server);

server.listen(env.PORT, () => {
  console.info(`✅ Modern Chat API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
});

async function shutdown(signal: string) {
  console.info(`Received ${signal}, shutting down gracefully...`);
  io.close();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
