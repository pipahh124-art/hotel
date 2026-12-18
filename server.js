const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { pool, initializeDatabase } = require('./db');

const app = express();
const production = process.env.NODE_ENV === 'production';
const sessionSecret = process.env.SESSION_SECRET;
if (production && (!sessionSecret || sessionSecret.length < 32)) {
  throw new Error('Set SESSION_SECRET to a random value of at least 32 characters in production.');
}
if (production) app.set('trust proxy', 1);
const SESSION_COOKIE = 'solera_session';
const SESSION_MAX_AGE = 864e5;
const signingSecret = sessionSecret || 'solera-local-development-only-secret';
app.use(express.json());
app.use((req, res, next) => {
  const rawCookie = (req.headers.cookie || '').split(';').map((item) => item.trim())
    .find((item) => item.startsWith(`${SESSION_COOKIE}=`));
  req.sessionUser = rawCookie ? readSession(rawCookie.slice(SESSION_COOKIE.length + 1)) : null;
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

function signSession(user) {
  const payload = Buffer.from(JSON.stringify({ user, expiresAt: Date.now() + SESSION_MAX_AGE })).toString('base64url');
  const signature = crypto.createHmac('sha256', signingSecret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function readSession(token) {
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra) return null;
  const expected = crypto.createHmac('sha256', signingSecret).update(payload).digest();
  let actual;
  try {
    actual = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data.expiresAt <= Date.now() || !data.user || !['admin', 'manager', 'resepsionis'].includes(data.user.role)) return null;
    return data.user;
  } catch {
    return null;
  }
}

const today = () => new Date().toISOString().slice(0, 10);
const query = async (sql, values = []) => {
  const [rows] = await pool.execute(sql, values);
  return rows;
};
const execute = async (sql, values = []) => {
  const [result] = await pool.execute(sql, values);
  return result;
};
const apiError = (status, message) => Object.assign(new Error(message), { status });
const wrap = (fn) => (req, res, next) => {
  Promise.resolve().then(() => fn(req, res, next)).catch((error) => {
    if (error.status) return res.status(error.status).json({ error: error.message });
    if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Data sudah ada (duplikat)' });
    if (error.code === 'ER_ROW_IS_REFERENCED_2' || error.code === 'ER_NO_REFERENCED_ROW_2') {
      return res.status(409).json({ error: 'Data masih digunakan oleh transaksi lain' });
    }
    console.error(error);
    return res.status(500).json({ error: 'Terjadi kesalahan pada server' });
  });
};

async function transaction(callback) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await callback(connection);
    await connection.commit();
    return result;
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      console.error('Gagal membatalkan transaksi MySQL:', rollbackError);
    }
    throw error;
  } finally {
    connection.release();
  }
}

const auth = (...roles) => (req, res, next) => {
  const user = req.sessionUser;
  if (!user) return res.status(401).json({ error: 'Silakan login terlebih dahulu' });
  if (roles.length && !roles.includes(user.role)) return res.status(403).json({ error: 'Akses ditolak untuk peran Anda' });
  next();
};

app.get('/api/health', wrap(async (req, res) => {
  await query('SELECT 1');
  res.json({ ok: true, database: 'connected' });
}));

/* ---------- Auth ---------- */
app.post('/api/login', wrap(async (req, res) => {
  const { username, password } = req.body || {};
  const rows = await query('SELECT * FROM app_users WHERE username = ?', [String(username || '').trim()]);
  const userRow = rows[0];
  if (!userRow || !bcrypt.compareSync(String(password || ''), userRow.password)) {
    throw apiError(401, 'Username atau password salah');
  }
  const user = { id: userRow.id, name: userRow.name, username: userRow.username, role: userRow.role };
  res.cookie(SESSION_COOKIE, signSession(user), {
    maxAge: SESSION_MAX_AGE, httpOnly: true, secure: production, sameSite: 'lax', path: '/',
  });
  res.json(user);
}));

app.post('/api/logout', (req, res) => {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure: production, sameSite: 'lax', path: '/' });
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => res.json(req.sessionUser || null));

/* ---------- Kamar ---------- */
const roomsQuery = `SELECT r.*, EXISTS(
  SELECT 1 FROM app_bookings b WHERE b.room_id = r.id AND b.status = 'checked_in'
) AS occupied FROM app_rooms r ORDER BY r.number`;

app.get('/api/rooms/public', wrap(async (req, res) => {
  const { from, to } = req.query;
  let rows = await query("SELECT * FROM app_rooms WHERE status = 'available' ORDER BY price, number");
  if (from && to) {
    const busy = await query(
      `SELECT DISTINCT room_id FROM app_bookings
       WHERE status IN ('booked', 'checked_in') AND check_in < ? AND check_out > ?`,
      [to, from],
    );
    const busyIds = new Set(busy.map((room) => Number(room.room_id)));
    rows = rows.map((room) => ({ ...room, free: !busyIds.has(Number(room.id)) }));
  }
  res.json(rows);
}));

app.get('/api/rooms', auth('admin', 'resepsionis'), wrap(async (req, res) => {
  res.json(await query(roomsQuery));
}));

app.post('/api/rooms', auth('admin'), wrap(async (req, res) => {
  const { number, type, price, capacity, description } = req.body || {};
  const roomPrice = Number(price);
  const roomCapacity = Number(capacity) || 2;
  if (!number || !type || !Number.isSafeInteger(roomPrice) || roomPrice <= 0) {
    throw apiError(400, 'Nomor, tipe, dan harga wajib diisi');
  }
  if (!Number.isSafeInteger(roomCapacity) || roomCapacity < 1) throw apiError(400, 'Kapasitas kamar tidak valid');
  await execute(
    'INSERT INTO app_rooms(number, type, price, capacity, description) VALUES (?, ?, ?, ?, ?)',
    [number, type, roomPrice, roomCapacity, description || ''],
  );
  res.json({ ok: true });
}));

app.put('/api/rooms/:id', auth('admin', 'resepsionis'), wrap(async (req, res) => {
  const { number, type, price, capacity, description, status } = req.body || {};
  const existing = await query('SELECT id FROM app_rooms WHERE id = ?', [req.params.id]);
  if (!existing.length) throw apiError(404, 'Kamar tidak ditemukan');
  if (!['available', 'maintenance'].includes(status)) throw apiError(400, 'Status kamar tidak valid');
  if (req.sessionUser.role === 'resepsionis') {
    await execute('UPDATE app_rooms SET status = ? WHERE id = ?', [status, req.params.id]);
  } else {
    const roomPrice = Number(price);
    const roomCapacity = Number(capacity);
    if (!number || !type || !Number.isSafeInteger(roomPrice) || roomPrice <= 0
      || !Number.isSafeInteger(roomCapacity) || roomCapacity < 1) {
      throw apiError(400, 'Nomor, tipe, harga, dan kapasitas kamar tidak valid');
    }
    await execute(
      'UPDATE app_rooms SET number = ?, type = ?, price = ?, capacity = ?, description = ?, status = ? WHERE id = ?',
      [number, type, roomPrice, roomCapacity, description || '', status, req.params.id],
    );
  }
  res.json({ ok: true });
}));

app.delete('/api/rooms/:id', auth('admin'), wrap(async (req, res) => {
  const bookings = await query('SELECT 1 FROM app_bookings WHERE room_id = ? LIMIT 1', [req.params.id]);
  if (bookings.length) throw apiError(409, 'Kamar punya riwayat reservasi, ubah status ke maintenance saja');
  await execute('DELETE FROM app_rooms WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
}));

/* ---------- Reservasi ---------- */
app.get('/api/bookings', auth('admin', 'resepsionis'), wrap(async (req, res) => {
  res.json(await query(
    `SELECT b.*, g.name AS guest_name, g.phone, r.number AS room_number, r.type AS room_type,
      COALESCE((SELECT SUM(p.amount) FROM app_payments p WHERE p.booking_id = b.id), 0) AS paid
     FROM app_bookings b
     JOIN app_guests g ON g.id = b.guest_id
     JOIN app_rooms r ON r.id = b.room_id
     ORDER BY b.check_in DESC, b.id DESC LIMIT 300`,
  ));
}));

function nightsBetween(checkIn, checkOut) {
  if (typeof checkIn !== 'string' || typeof checkOut !== 'string'
    || !/^\d{4}-\d{2}-\d{2}$/.test(checkIn) || !/^\d{4}-\d{2}-\d{2}$/.test(checkOut)) return 0;
  const start = new Date(`${checkIn}T00:00:00.000Z`);
  const end = new Date(`${checkOut}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())
    || start.toISOString().slice(0, 10) !== checkIn || end.toISOString().slice(0, 10) !== checkOut) return 0;
  return Math.round((end - start) / 864e5);
}

app.post('/api/bookings', auth('admin', 'resepsionis'), wrap(async (req, res) => {
  const { guest_name: guestName, phone, email, room_id: roomId, check_in: checkIn, check_out: checkOut, guests } = req.body || {};
  const nights = nightsBetween(checkIn, checkOut);
  if (!guestName || !roomId || !checkIn || !checkOut) throw apiError(400, 'Lengkapi data reservasi');
  if (nights < 1) throw apiError(400, 'Tanggal check-out harus setelah check-in');

  const guestCount = Number(guests) || 1;
  if (!Number.isSafeInteger(guestCount) || guestCount < 1) throw apiError(400, 'Jumlah tamu tidak valid');

  await transaction(async (connection) => {
    const [rooms] = await connection.execute('SELECT * FROM app_rooms WHERE id = ? FOR UPDATE', [roomId]);
    const room = rooms[0];
    if (!room || room.status !== 'available') throw apiError(400, 'Kamar tidak tersedia');
    if (guestCount > room.capacity) throw apiError(400, `Kapasitas kamar maksimal ${room.capacity} tamu`);
    const [clashes] = await connection.execute(
      `SELECT 1 FROM app_bookings
       WHERE room_id = ? AND status IN ('booked', 'checked_in') AND check_in < ? AND check_out > ? LIMIT 1`,
      [roomId, checkOut, checkIn],
    );
    if (clashes.length) throw apiError(409, 'Kamar sudah dipesan pada tanggal tersebut');

    let guestId;
    if (phone) {
      const [existingGuests] = await connection.execute(
        'SELECT id FROM app_guests WHERE name = ? AND phone = ? LIMIT 1',
        [guestName, phone],
      );
      guestId = existingGuests[0] && existingGuests[0].id;
    }
    if (!guestId) {
      const [guestResult] = await connection.execute(
        'INSERT INTO app_guests(name, phone, email) VALUES (?, ?, ?)',
        [guestName, phone || '', email || ''],
      );
      guestId = guestResult.insertId;
    }
    await connection.execute(
      `INSERT INTO app_bookings(guest_id, room_id, check_in, check_out, guests, total, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [guestId, roomId, checkIn, checkOut, guestCount, Number(room.price) * nights, req.sessionUser.id],
    );
  });
  res.json({ ok: true });
}));

app.patch('/api/bookings/:id', auth('admin', 'resepsionis'), wrap(async (req, res) => {
  const { status } = req.body || {};
  await transaction(async (connection) => {
    const [bookings] = await connection.execute('SELECT status FROM app_bookings WHERE id = ? FOR UPDATE', [req.params.id]);
    const booking = bookings[0];
    if (!booking) throw apiError(404, 'Reservasi tidak ditemukan');
    const transitions = { booked: ['checked_in', 'cancelled'], checked_in: ['checked_out'] };
    if (!transitions[booking.status] || !transitions[booking.status].includes(status)) {
      throw apiError(400, 'Perubahan status reservasi tidak valid');
    }
    if (status === 'cancelled') {
      const [payments] = await connection.execute('SELECT 1 FROM app_payments WHERE booking_id = ? LIMIT 1', [req.params.id]);
      if (payments.length) throw apiError(400, 'Reservasi yang sudah menerima pembayaran tidak dapat dibatalkan');
    }
    await connection.execute('UPDATE app_bookings SET status = ? WHERE id = ?', [status, req.params.id]);
  });
  res.json({ ok: true });
}));

app.post('/api/bookings/:id/payments', auth('admin', 'resepsionis'), wrap(async (req, res) => {
  const result = await transaction(async (connection) => {
    const [bookings] = await connection.execute(
      'SELECT id, total, status FROM app_bookings WHERE id = ? FOR UPDATE',
      [req.params.id],
    );
    const booking = bookings[0];
    if (!booking) throw apiError(404, 'Reservasi tidak ditemukan');
    if (booking.status === 'cancelled') throw apiError(400, 'Reservasi yang dibatalkan tidak dapat menerima pembayaran');
    const amount = Number(req.body && req.body.amount);
    const method = req.body && req.body.method;
    if (!Number.isSafeInteger(amount) || amount <= 0) throw apiError(400, 'Jumlah pembayaran harus berupa angka positif');
    if (!['cash', 'transfer', 'card'].includes(method)) throw apiError(400, 'Metode pembayaran tidak valid');
    const [paidRows] = await connection.execute(
      'SELECT COALESCE(SUM(amount), 0) AS total FROM app_payments WHERE booking_id = ?',
      [booking.id],
    );
    const paid = Number(paidRows[0].total);
    const total = Number(booking.total);
    if (amount > total - paid) throw apiError(400, 'Pembayaran melebihi sisa tagihan');
    await connection.execute(
      `INSERT INTO app_payments(booking_id, amount, method, reference, created_by)
       VALUES (?, ?, ?, ?, ?)`,
      [booking.id, amount, method, String((req.body && req.body.reference) || '').trim(), req.sessionUser.id],
    );
    return { paid: paid + amount, balance: total - paid - amount };
  });
  res.json({ ok: true, ...result });
}));

/* ---------- Tamu ---------- */
app.get('/api/guests', auth('admin', 'resepsionis'), wrap(async (req, res) => {
  res.json(await query(
    `SELECT g.*, COUNT(b.id) AS stays,
      COALESCE(SUM(CASE WHEN b.status != 'cancelled' THEN b.total END), 0) AS spent
     FROM app_guests g LEFT JOIN app_bookings b ON b.guest_id = g.id
     GROUP BY g.id ORDER BY g.name`,
  ));
}));

/* ---------- Statistik & laporan ---------- */
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
app.get('/api/stats', auth(), wrap(async (req, res) => {
  const month = today().slice(0, 7);
  const revenueKeys = [];
  for (let offset = 5; offset >= 0; offset--) {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() - offset);
    revenueKeys.push({ key: date.toISOString().slice(0, 7), label: BULAN[date.getMonth()] });
  }
  const [roomCounts, inHouse, monthly, staff, byType, arrivals, departures, ...revenueRows] = await Promise.all([
    query('SELECT COUNT(*) AS count FROM app_rooms'),
    query("SELECT COUNT(DISTINCT room_id) AS rooms, COALESCE(SUM(guests), 0) AS guests FROM app_bookings WHERE status = 'checked_in'"),
    query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(total), 0) AS revenue
       FROM app_bookings WHERE status != 'cancelled' AND DATE_FORMAT(check_in, '%Y-%m') = ?`,
      [month],
    ),
    query('SELECT COUNT(*) AS count FROM app_users'),
    query(
      `SELECT r.type AS name, COUNT(*) AS value FROM app_bookings b
       JOIN app_rooms r ON r.id = b.room_id
       WHERE b.status != 'cancelled' GROUP BY r.type`,
    ),
    query(
      `SELECT b.id, g.name AS guest_name, r.number AS room_number, r.type AS room_type, b.check_in, b.check_out
       FROM app_bookings b JOIN app_guests g ON g.id = b.guest_id JOIN app_rooms r ON r.id = b.room_id
       WHERE b.status = 'booked' AND b.check_in <= ?`,
      [today()],
    ),
    query(
      `SELECT b.id, g.name AS guest_name, r.number AS room_number, r.type AS room_type, b.check_in, b.check_out
       FROM app_bookings b JOIN app_guests g ON g.id = b.guest_id JOIN app_rooms r ON r.id = b.room_id
       WHERE b.status = 'checked_in' AND b.check_out <= ?`,
      [today()],
    ),
    ...revenueKeys.map(({ key }) => query(
      `SELECT COALESCE(SUM(total), 0) AS value FROM app_bookings
       WHERE status != 'cancelled' AND DATE_FORMAT(check_in, '%Y-%m') = ?`,
      [key],
    )),
  ]);
  const totalRooms = Number(roomCounts[0].count);
  const occupiedRooms = Number(inHouse[0].rooms);
  const revenue = revenueRows.map((rows, index) => ({
    label: revenueKeys[index].label,
    value: Number(rows[0].value),
  }));
  res.json({
    totalBookings: Number(monthly[0].count),
    revenueMonth: Number(monthly[0].revenue),
    occupancy: totalRooms ? Math.round((occupiedRooms / totalRooms) * 100) : 0,
    guestsInHouse: Number(inHouse[0].guests),
    totalRooms,
    occupiedRooms,
    staff: Number(staff[0].count),
    revenue,
    byType,
    arrivals,
    departures,
  });
}));

app.get('/api/report.csv', auth('admin', 'manager'), wrap(async (req, res) => {
  const rows = await query(
    `SELECT b.id, g.name, r.number, r.type, b.check_in, b.check_out, b.guests, b.total, b.status
     FROM app_bookings b JOIN app_guests g ON g.id = b.guest_id JOIN app_rooms r ON r.id = b.room_id
     ORDER BY b.check_in DESC`,
  );
  const csvValue = (value) => `"${String(value == null ? '' : value).replace(/"/g, '""')}"`;
  const csv = [
    'ID,Tamu,Kamar,Tipe,Check-in,Check-out,Jumlah Tamu,Total,Status',
    ...rows.map((row) => Object.values(row).map(csvValue).join(',')),
  ].join('\n');
  res.set({ 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename=laporan-solera.csv' }).send(csv);
}));

/* ---------- Pengguna (admin) ---------- */
app.get('/api/users', auth('admin'), wrap(async (req, res) => {
  res.json(await query('SELECT id, name, username, role, created_at FROM app_users ORDER BY id'));
}));

app.post('/api/users', auth('admin'), wrap(async (req, res) => {
  const { name, username, password, role } = req.body || {};
  if (!name || !username || !password || password.length < 6) {
    throw apiError(400, 'Isi semua data, password minimal 6 karakter');
  }
  if (!['admin', 'manager', 'resepsionis'].includes(role)) throw apiError(400, 'Peran pengguna tidak valid');
  await execute(
    'INSERT INTO app_users(name, username, password, role) VALUES (?, ?, ?, ?)',
    [name, username.trim(), bcrypt.hashSync(password, 10), role],
  );
  res.json({ ok: true });
}));

app.delete('/api/users/:id', auth('admin'), wrap(async (req, res) => {
  if (Number(req.params.id) === Number(req.sessionUser.id)) throw apiError(400, 'Tidak bisa menghapus akun sendiri');
  await execute('DELETE FROM app_users WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
}));

async function start() {
  await initializeDatabase();
  const port = Number(process.env.PORT || 3000);
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(port, '0.0.0.0', () => {
      console.log(`Solera Hotel berjalan di http://localhost:${port}`);
      resolve(listener);
    });
    listener.once('error', reject);
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      server.close(async () => {
        await pool.end();
        process.exitCode = 0;
      });
    });
  }
}

start().catch(async (error) => {
  console.error('Solera Hotel gagal memulai:', error);
  await pool.end();
  process.exitCode = 1;
});
