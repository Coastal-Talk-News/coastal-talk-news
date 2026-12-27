import { monitorBandwidth } from '../modules/dashboard/bandwidth.js';
import { createPrismaClient, type Database } from '@coastal-talk-news/db';
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import type { Env } from '../config/env.js';

declare module 'fastify' {
  interface FastifyInstance {
    prisma: Database;
    getBandwidth: ReturnType<typeof monitorBandwidth>['get'];
  }
}

async function prismaPlugin(
  app: FastifyInstance,
  options: { env: Env },
): Promise<void> {
  const prisma = createPrismaClient(options.env.DATABASE_URL);

  const meter = monitorBandwidth(prisma, options.env);
  app.decorate('prisma', meter.client);
  app.decorate('getBandwidth', meter.get);
  app.addHook('onClose', async () => {
    await meter.close();
    await prisma.$disconnect();
  });
}

export default fp(prismaPlugin, { name: 'prisma' });
