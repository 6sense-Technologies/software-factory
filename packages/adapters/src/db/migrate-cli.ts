import { createDb } from './client.js';
import { migrateDb } from './migrate.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  process.stderr.write('set DATABASE_URL\n');
  process.exit(1);
}

const { db, sql } = createDb(databaseUrl);
await migrateDb(db);
await sql.end();
process.stdout.write('migrations applied\n');
