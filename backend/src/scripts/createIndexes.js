#!/usr/bin/env node
/**
 * Build the indexes production relies on (`npm run indexes`).
 *
 * Production runs with autoIndex off, so a model's indexes exist only if
 * createIndexes() in config/db.js builds them. The server already runs it at
 * every start; this runs the same function on its own, for a restored or new
 * database. It only adds what is missing and never drops an index.
 *
 *   cd backend && node src/scripts/createIndexes.js
 */
require('dotenv').config();
const mongoose = require('mongoose');
const { connectDB, createIndexes } = require('../config/db');

async function main() {
  await connectDB();
  const ok = await createIndexes();
  await mongoose.disconnect();
  if (!ok) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`[indexes] ${e.message}`);
    process.exit(1);
  });
}
