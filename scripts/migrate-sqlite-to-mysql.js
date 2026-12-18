require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const Database = require('better-sqlite3');
const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');

const tables = [
  { source: 'users', target: 'app_users', columns: ['id', 'name', 'username', 'password', 'role', 'created_at'] },
  { source: 'rooms', target: 'app_rooms', columns: ['id', 'number', 'type', 'price', 'capacity', 'description', 'status'] },
  { source: 'guests', target: 'app_guests', columns: ['id', 'name', 'phone', 'email', 'created_at'] },
  { source: 'bookings', target: 'app_bookings', columns: ['id', 'guest_id', 'room_id', 'check_in', 'check_out', 'guests', 'total', 'status', 'created_by', 'created_at'] },
  { source: 'payments', target: 'app_payments', columns: ['id', 'booking_id', 'amount', 'method', 'reference', 'created_by', 'created_at'] },
];

function databaseConfig() {
  for (const name of ['DB_HOST', 'DB_USER', 'DB_NAME']) {
    if (!process.env[name]) throw new Error(`Set ${name} in the .env file before running the migration.`);
  }
  const port = Number(process.env.DB_PORT || 3306);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('DB_PORT must be a valid TCP port.');
  return {
    host: process.env.DB_HOST,
    port,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME,
    charset: 'utf8mb4',
    dateStrings: true,
  };
}

async function ensureSchema(connection) {
  const schema = fs.readFileSync(path.join(__dirname, '..', 'database', 'schema.sql'), 'utf8');
  for (const statement of schema.split(';').map((part) => part.trim()).filter(Boolean)) {
    await connection.query(statement);
  }
}

function comparable(value) {
  return value === null || value === undefined ? null : String(value);
}

async function verifyMigration(connection, sourceRows) {
  const counts = [];
  for (const table of tables) {
    const expected = sourceRows.get(table.source);
    const [actual] = await connection.query(
      `SELECT ${table.columns.map((column) => `\`${column}\``).join(', ')} FROM ${table.target} ORDER BY id`,
    );
    if (actual.length !== expected.length) {
      throw new Error(`Verification failed for ${table.source}: expected ${expected.length} rows, found ${actual.length}.`);
    }
    for (let index = 0; index < expected.length; index++) {
      for (const column of table.columns) {
        if (comparable(actual[index][column]) !== comparable(expected[index][column])) {
          throw new Error(`Verification failed for ${table.source}.${column} at id ${expected[index].id}.`);
        }
      }
    }
    counts.push({ table: table.source, count: actual.length });
  }

  const [foreignKeyErrors] = await connection.query(
    `SELECT COUNT(*) AS count
     FROM app_bookings b
     LEFT JOIN app_guests g ON g.id = b.guest_id
     LEFT JOIN app_rooms r ON r.id = b.room_id
     LEFT JOIN app_users u ON u.id = b.created_by
     WHERE g.id IS NULL OR r.id IS NULL OR (b.created_by IS NOT NULL AND u.id IS NULL)`,
  );
  if (Number(foreignKeyErrors[0].count) !== 0) throw new Error('MySQL booking foreign-key verification failed.');
  return counts;
}

async function main() {
  const sourcePath = path.resolve(process.argv[2] || path.join(__dirname, '..', 'solera.db'));
  if (!fs.existsSync(sourcePath)) throw new Error(`SQLite source database does not exist: ${sourcePath}`);

  const sqlite = new Database(sourcePath, { readonly: true, fileMustExist: true });
  let connection;
  try {
    const integrity = sqlite.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') throw new Error(`SQLite integrity check failed: ${integrity}`);
    const foreignKeyErrors = sqlite.pragma('foreign_key_check');
    if (foreignKeyErrors.length) throw new Error('SQLite contains foreign-key violations; migration was not started.');

    const sourceRows = new Map(tables.map(({ source }) => [source, sqlite.prepare(`SELECT * FROM ${source} ORDER BY id`).all()]));
    connection = await mysql.createConnection(databaseConfig());
    await ensureSchema(connection);

    for (const { target } of tables) {
      const [rows] = await connection.query(`SELECT COUNT(*) AS count FROM ${target}`);
      if (Number(rows[0].count) !== 0) {
        throw new Error(`Migration refused: ${target} is not empty. Existing MySQL application data was left unchanged.`);
      }
    }

    await connection.beginTransaction();
    let verifiedCounts;
    try {
      for (const table of tables) {
        const placeholders = table.columns.map(() => '?').join(', ');
        const columnList = table.columns.map((column) => `\`${column}\``).join(', ');
        const statement = `INSERT INTO ${table.target} (${columnList}) VALUES (${placeholders})`;
        for (const row of sourceRows.get(table.source)) {
          await connection.execute(statement, table.columns.map((column) => row[column]));
        }
      }
      verifiedCounts = await verifyMigration(connection, sourceRows);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    }

    for (const { table, count } of verifiedCounts) console.log(`${table}: ${count} rows verified`);
    console.log('SQLite-to-MySQL migration and row-by-row verification completed.');
  } finally {
    sqlite.close();
    if (connection) await connection.end();
  }
}

main().catch((error) => {
  console.error(`SQLite-to-MySQL migration failed: ${error.message}`);
  process.exitCode = 1;
});
