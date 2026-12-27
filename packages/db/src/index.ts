import { PrismaClient, type Prisma } from '@prisma/client';
export * from '@prisma/client';

export function createPrismaClient(connectionString: string): PrismaClient {
  if (!/^mongodb(?:\+srv)?:\/\/[^/]+\/[^/?#]+(?:\?|$)/.test(connectionString)) {
    throw new Error(
      'DATABASE_URL must be a MongoDB URI including the database name.',
    );
  }
  return new PrismaClient({
    datasourceUrl: connectionString,
    transactionOptions: { maxWait: 10_000, timeout: 30_000 },
  });
}

export type Database = PrismaClient;
export type TransactionClient = Prisma.TransactionClient;
