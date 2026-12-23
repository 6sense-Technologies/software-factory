import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.js';

export type FactoryDb = PostgresJsDatabase<typeof schema>;

export function createDb(databaseUrl: string): { db: FactoryDb; sql: postgres.Sql } {
  const sql = postgres(databaseUrl, { max: 10 });
  const db = drizzle(sql, { schema });
  return { db, sql };
}
