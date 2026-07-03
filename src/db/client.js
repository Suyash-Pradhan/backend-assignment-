import { Pool } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import * as schema from './schema.js';
import 'dotenv/config';

// neon-http does NOT support transactions — use the WebSocket-based Pool instead.
// Pool maintains persistent connections and supports db.transaction() correctly.
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export const db = drizzle(pool, { schema });