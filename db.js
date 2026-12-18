require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');

for (const name of ['DB_HOST', 'DB_USER', 'DB_NAME']) {
  if (!process.env[name]) throw new Error(`Set ${name} in the .env file before starting Solera Hotel.`);
}

const port = Number(process.env.DB_PORT || 3306);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('DB_PORT must be a valid TCP port.');
}

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  charset: 'utf8mb4',
  dateStrings: true,
});

const roomSeed = [
  ['101', 'Standard', 650000, 2, 'Kamar nyaman dengan tempat tidur queen dan pemandangan taman.'],
  ['102', 'Standard', 650000, 2, 'Kamar nyaman dengan tempat tidur twin dan kerja ringkas.'],
  ['103', 'Standard', 650000, 2, 'Kamar tenang dengan pencahayaan hangat dan kamar mandi marmer.'],
  ['201', 'Deluxe', 1100000, 3, 'Ruang luas dengan balkon pribadi dan bathtub berendam.'],
  ['202', 'Deluxe', 1100000, 3, 'Deluxe dengan sudut duduk dan pemandangan kolam.'],
  ['203', 'Deluxe', 1100000, 3, 'Deluxe elegan dengan aksen kayu dan ranjang king.'],
  ['301', 'Executive Suite', 1800000, 4, 'Suite dengan ruang tamu terpisah dan akses lounge eksekutif.'],
  ['302', 'Executive Suite', 1800000, 4, 'Suite sudut panorama kota dengan area makan pribadi.'],
  ['401', 'Family Chalet', 2300000, 6, 'Chalet dua kamar tidur, cocok untuk keluarga besar.'],
  ['402', 'Family Chalet', 2300000, 6, 'Chalet luas dengan teras dan dapur kecil.'],
];

async function initializeDatabase() {
  const schema = fs.readFileSync(path.join(__dirname, 'database', 'schema.sql'), 'utf8');
  for (const statement of schema.split(';').map((part) => part.trim()).filter(Boolean)) {
    await pool.query(statement);
  }

  const tableNames = ['app_users', 'app_rooms', 'app_guests', 'app_bookings', 'app_payments'];
  const counts = {};
  for (const table of tableNames) {
    const [rows] = await pool.query(`SELECT COUNT(*) AS count FROM ${table}`);
    counts[table] = Number(rows[0].count);
  }
  if (counts.app_users > 0) return;
  if (Object.values(counts).some((count) => count > 0)) {
    throw new Error('The Solera application tables contain data but no users; refusing to seed a partial database.');
  }

  const production = process.env.NODE_ENV === 'production';
  const users = production
    ? [{
      name: 'Administrator',
      username: String(process.env.ADMIN_USERNAME || '').trim(),
      password: process.env.ADMIN_PASSWORD || '',
      role: 'admin',
    }]
    : [
      { name: 'Administrator', username: 'admin', password: 'admin123', role: 'admin' },
      { name: 'Rina Manager', username: 'manager', password: 'manager123', role: 'manager' },
      { name: 'Dewi Resepsionis', username: 'resepsionis', password: 'resepsionis123', role: 'resepsionis' },
    ];

  if (production && (!users[0].username || users[0].password.length < 12)) {
    throw new Error('Set ADMIN_USERNAME and ADMIN_PASSWORD (minimum 12 characters) before initializing a production database.');
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    for (const user of users) {
      await connection.execute(
        'INSERT INTO app_users(name, username, password, role) VALUES (?, ?, ?, ?)',
        [user.name, user.username, bcrypt.hashSync(user.password, 10), user.role],
      );
    }
    for (const room of roomSeed) {
      await connection.execute(
        'INSERT INTO app_rooms(number, type, price, capacity, description) VALUES (?, ?, ?, ?, ?)',
        room,
      );
    }

    if (!production) {
      const names = ['Budi Santoso', 'Siti Aminah', 'Andi Wijaya', 'Maya Putri', 'Rizky Pratama', 'Lina Hartono', 'Doni Saputra', 'Fitri Handayani', 'Agus Setiawan', 'Nadia Rahma'];
      for (let i = 0; i < names.length; i++) {
        const name = names[i];
        await connection.execute(
          'INSERT INTO app_guests(name, phone, email) VALUES (?, ?, ?)',
          [name, `08123${String(100000 + i * 7919).slice(0, 6)}`, `${name.split(' ')[0].toLowerCase()}@mail.com`],
        );
      }

      const [rooms] = await connection.query('SELECT id, price, capacity FROM app_rooms ORDER BY id');
      const day = (offset) => {
        const date = new Date();
        date.setDate(date.getDate() + offset);
        return date.toISOString().slice(0, 10);
      };
      const addBooking = async (guestIndex, roomIndex, offset, nights, status) => {
        const room = rooms[roomIndex % rooms.length];
        await connection.execute(
          `INSERT INTO app_bookings(guest_id, room_id, check_in, check_out, guests, total, status, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, 3)`,
          [
            (guestIndex % names.length) + 1,
            room.id,
            day(offset),
            day(offset + nights),
            Math.min(2, room.capacity),
            room.price * nights,
            status,
          ],
        );
      };
      for (let month = 1; month <= 5; month++) {
        for (let index = 0; index < 5 + (month % 3); index++) {
          await addBooking(month * 3 + index, month + index * 2, -month * 30 - index * 4, 1 + ((month + index) % 3), 'checked_out');
        }
      }
      for (let index = 0; index < 4; index++) await addBooking(index, index * 2, -1, 3, 'checked_in');
      for (let index = 0; index < 3; index++) await addBooking(index, index * 2 + 1, 0, 2, 'booked');
      await addBooking(8, 5, 4, 2, 'booked');
      await addBooking(9, 6, -6, 2, 'checked_out');
      await addBooking(2, 3, -9, 1, 'cancelled');
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = { pool, initializeDatabase };
