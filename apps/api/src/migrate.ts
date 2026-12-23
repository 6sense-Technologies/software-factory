import { createDb, migrateDb } from '@factory/adapters';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  process.stderr.write('DATABASE_URL is required\n');
  process.exit(1);
}

const { db, sql } = createDb(databaseUrl);
try {
  await migrateDb(db);
} finally {
  await sql.end();
}
