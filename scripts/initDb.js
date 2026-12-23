const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config();

async function initDatabase() {
  const schemaPath = path.join(__dirname, '..', 'schema.sql');
  const dbName = process.env.DB_NAME || 'foodbridge_db';
  const useSsl = String(process.env.DB_SSL || '').toLowerCase() === 'true';

  let sql = fs.readFileSync(schemaPath, 'utf8');
  if (dbName !== 'foodbridge_db') {
    sql = sql
      .replace(/CREATE DATABASE IF NOT EXISTS foodbridge_db[\s\S]*?;/i, '')
      .replace(/USE foodbridge_db;/i, `USE \`${dbName.replace(/`/g, '')}\`;`);
  }

  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    ...(dbName !== 'foodbridge_db' ? { database: dbName } : {}),
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    multipleStatements: true
  });

  try {
    await connection.query(sql);
    console.log('FoodBridge database and tables initialized successfully.');
  } finally {
    await connection.end();
  }
}

initDatabase().catch((err) => {
  console.error('Failed to initialize database:', err.message);
  process.exit(1);
});
