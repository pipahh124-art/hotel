const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const rp = (n) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtD = (d) => new Date(d).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
const iso = (off = 0) => { const d = new Date(); d.setDate(d.getDate() + off); return d.toISOString().slice(0, 10); };
const ICON = { Standard: '🛏', Deluxe: '🛁', 'Executive Suite': '🥂', 'Family Chalet': '🏡' };
const ROOM_IMAGE = {
  Standard: 'assets/room-family.jpg',
  Deluxe: 'assets/room-deluxe.jpg',
  'Executive Suite': 'assets/room-executive.jpg',
  'Family Chalet': 'assets/room-standard.jpg',
};
const STAT = { booked: 'Dipesan', checked_in: 'Check-in', checked_out: 'Check-out', cancelled: 'Batal' };
let me = null;

async function api(url, method = 'GET', body) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Terjadi kesalahan');
  return d;
}
function toast(m) { const t = document.createElement('div'); t.textContent = m; $('#toast').append(t); setTimeout(() => t.remove(), 3200); }
function modal(html) { $('#modal').innerHTML = html; $('#overlay').hidden = false; }
function closeModal() { $('#overlay').hidden = true; }
$('#overlay').addEventListener('mousedown', (e) => { if (e.target.id === 'overlay') closeModal(); });
const formData = (f) => Object.fromEntries(new FormData(f));

/* ================= LANDING ================= */
$('#aFrom').value = iso(1);
$('#aTo').value = iso(3);
$('#aFrom').min = iso();

async function loadRooms(from, to) {
  const query = from && to ? `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}` : '';
  const rooms = await api('/api/rooms/public' + query);
  const byType = [...new Map(rooms.map((room) => [room.type, room])).values()];
  $('#roomGrid').innerHTML = byType.map((room, index) => {
    const free = room.free !== false;
    const available = free && room.capacity >= +$('#aGuests').value;
    const label = !free ? 'Penuh' : room.capacity < +$('#aGuests').value ? 'Kapasitas kurang' : 'Tersedia';
    return `<article class="public-room"><div class="room-photo room-photo-${index % 3}" style="background-image:linear-gradient(0deg,#0004,transparent 55%),url('${ROOM_IMAGE[room.type] || 'assets/solera-suite.jpg'}')"><span class="room-state ${available ? 'available' : 'unavailable'}">${label}</span></div>
      <div class="public-room-info"><div class="room-type">${esc(room.type)}</div><h3>${esc(room.type === 'Standard' ? 'Soléra Classic' : room.type === 'Deluxe' ? 'Soléra Deluxe' : room.type === 'Executive Suite' ? 'Executive Suite' : 'Family Chalet')}</h3>
      <p>${esc(room.description)}</p><div class="room-card-bottom"><b>${rp(room.price)} <small>/ malam</small></b><button type="button" onclick="requestRoom('${encodeURIComponent(room.type)}')">Pesan →</button></div></div></article>`;
  }).join('') || '<p class="room-loading">Belum ada kamar tersedia untuk tanggal tersebut.</p>';
}
$('#availability').addEventListener('submit', async (e) => {
  e.preventDefault();
  const from = $('#aFrom').value, to = $('#aTo').value;
  if (to <= from) return toast('Check-out harus setelah check-in.');
  try { await loadRooms(from, to); $('#rooms').scrollIntoView({ behavior: 'smooth' }); }
  catch (error) { toast(error.message); }
});
loadRooms().catch((error) => { $('#roomGrid').innerHTML = `<p class="room-loading">${esc(error.message)}</p>`; });

window.requestRoom = (encodedType) => {
  $('#contactMessage').value = `Halo, saya ingin menanyakan reservasi kamar ${decodeURIComponent(encodedType)}.`;
  $('#contact').scrollIntoView({ behavior: 'smooth' });
};
$('#contactForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const data = formData(e.target);
  const subject = encodeURIComponent(`Pertanyaan reservasi dari ${data.name}`);
  const body = encodeURIComponent(`${data.message}\n\nNama: ${data.name}\nEmail: ${data.email}`);
  window.location.href = `mailto:reservasi@solerahotel.id?subject=${subject}&body=${body}`;
});

window.openStaffLogin = () => {
  modal(`<h3>Login Staf</h3><p style="color:var(--mut);margin:-.8rem 0 1.2rem">Masuk untuk mengelola operasional Soléra Hotel.</p>
    <form id="staffLoginForm"><label>Username atau email<input name="username" autocomplete="username" required autofocus></label>
    <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
    <p class="err" id="staffLoginError"></p><div class="acts"><button type="button" class="btn ghost sm" onclick="closeModal()">Batal</button><button class="btn gold sm">Masuk</button></div></form>`);
  $('#staffLoginForm').onsubmit = async (e) => {
    e.preventDefault();
    try { me = await api('/api/login', 'POST', formData(e.target)); closeModal(); showApp(); }
    catch (error) { $('#staffLoginError').textContent = error.message; }
  };
};

/* ================= DASHBOARD ================= */
const MENU = [
  ['dashboard', '▦', 'Dashboard', ['admin', 'manager', 'resepsionis']],
  ['bookings', '📅', 'Reservasi', ['admin', 'resepsionis']],
  ['rooms', '🛏', 'Kamar', ['admin', 'resepsionis']],
  ['guests', '👥', 'Tamu', ['admin', 'resepsionis']],
  ['report', '📈', 'Laporan', ['admin', 'manager']],
  ['users', '🔐', 'Pengguna', ['admin']],
];
const ROLE = { admin: 'Administrator', manager: 'Manager', resepsionis: 'Resepsionis' };
const can = (...r) => r.includes(me.role);

async function showApp() {
  $('#site').hidden = true; $('#app').hidden = false; scrollTo(0, 0);
  $('#app').innerHTML = `<aside class="side"><div class="logo"><img class="side-brand" src="assets/solera-logo.png" alt="Solera Hotel"></div>
  ${MENU.filter((m) => m[3].includes(me.role)).map((m) => `<a data-v="${m[0]}"><span>${m[1]}</span>${m[2]}</a>`).join('')}
  <div class="me"><small>${ROLE[me.role]}</small>${esc(me.name)}<br><a id="out" style="padding:.5rem 0;margin:0;color:var(--red)">⎋ Keluar</a></div></aside><main id="main"><header class="topbar"><div class="topbar-status"><span class="online-dot"></span>Online</div><div class="profile-chip"><div class="avatar">${esc(me.name.charAt(0))}</div><div><b>${esc(me.name)}</b><small>${ROLE[me.role]}</small></div></div></header><div id="viewRoot"></div></main>`;
  $$('.side a[data-v]').forEach((a) => (a.onclick = () => go(a.dataset.v)));
  $('#out').onclick = async () => { await api('/api/logout', 'POST'); me = null; $('#app').hidden = true; $('#site').hidden = false; };
  go('dashboard');
}
function go(v) {
  $$('.side a[data-v]').forEach((a) => a.classList.toggle('on', a.dataset.v === v));
  const m = $('#viewRoot'); m.innerHTML = '<div class="view" id="view"></div>';
  ({ dashboard, bookings, rooms, guests, report, users })[v]($('#view')).catch((e) => toast(e.message));
}
const head = (t, sub, extra = '') => `<div class="top"><div><h2>${t}</h2><p>${sub}</p></div><div class="tools">${extra}</div></div>`;
function countUp(el, to, fmt = (x) => x) { const t0 = performance.now(); const f = (t) => { const p = Math.min(1, (t - t0) / 1200); el.textContent = fmt(Math.round(to * (1 - Math.pow(1 - p, 3)))); if (p < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); }

function lineChart(data) {
  const W = 560, H = 220, p = 30, max = Math.max(...data.map((d) => d.value), 1);
  const pts = data.map((d, i) => [p + (i * (W - 2 * p)) / (data.length - 1), H - p - (d.value / max) * (H - 2 * p)]);
  const path = pts.map((q, i) => (i ? 'L' : 'M') + q[0] + ' ' + q[1]).join(' ');
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%"><defs><linearGradient id="lg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9a24b" stop-opacity=".35"/><stop offset="1" stop-color="#c9a24b" stop-opacity="0"/></linearGradient></defs>
  ${[0, .5, 1].map((k) => `<line x1="${p}" x2="${W - p}" y1="${H - p - k * (H - 2 * p)}" y2="${H - p - k * (H - 2 * p)}" stroke="#1c3a2c"/>`).join('')}
  <path d="${path} L${pts.at(-1)[0]} ${H - p} L${p} ${H - p}Z" fill="url(#lg)"/>
  <path d="${path}" fill="none" stroke="#e8cf8c" stroke-width="2.5" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1"><animate attributeName="stroke-dashoffset" from="1" to="0" dur="1.6s" fill="freeze"/></path>
  ${pts.map((q, i) => `<circle cx="${q[0]}" cy="${q[1]}" r="4" fill="#c9a24b"><title>${data[i].label}: ${rp(data[i].value)}</title></circle><text x="${q[0]}" y="${H - 8}" fill="#9fb0a4" font-size="11" text-anchor="middle">${data[i].label}</text>`).join('')}</svg>`;
}
function donut(data) {
  const cols = ['#c9a24b', '#3a8f63', '#4a7fc1', '#d0623f'], tot = data.reduce((a, b) => a + b.value, 0) || 1; let off = 0, R = 52, C = 2 * Math.PI * R;
  const arcs = data.map((d, i) => { const len = (d.value / tot) * C; const s = `<circle r="${R}" cx="70" cy="70" fill="none" stroke="${cols[i % 4]}" stroke-width="22" stroke-dasharray="0 ${C}" transform="rotate(-90 70 70)" stroke-dashoffset="${-off}"><animate attributeName="stroke-dasharray" from="0 ${C}" to="${len - 2} ${C - len + 2}" dur="1.2s" begin="${i * .15}s" fill="freeze"/></circle>`; off += len; return s; }).join('');
  return `<div style="display:flex;gap:1rem;align-items:center;flex-wrap:wrap"><svg viewBox="0 0 140 140" width="150">${arcs}<text x="70" y="75" text-anchor="middle" fill="#efe9d8" font-size="20" font-family="Cormorant Garamond">${tot}</text></svg>
  <div class="legend">${data.map((d, i) => `<span style="--c:${cols[i % 4]}">${esc(d.name)} · ${Math.round((d.value / tot) * 100)}%</span>`).join('')}</div></div>`;
}

async function dashboard(v) {
  const s = await api('/api/stats');
  v.innerHTML = `
  <section class="dashboard-hero">
    <div><p>Welcome to</p><h2>SOLERA HOTEL</h2><span>Experience comfort. Experience premium.</span>${can('admin', 'resepsionis') ? '<button class="hero-action" onclick="go(\'bookings\')">Kelola Reservasi</button>' : ''}</div>
  </section>
  ${can('admin', 'resepsionis') ? `<section class="quick-actions">
    <button onclick="go('bookings')"><i>▣</i><span>Check-in/<br>Check-out</span></button>
    <button onclick="go('rooms')"><i>🛏</i><span>Kelola<br>Kamar</span></button>
    <button onclick="go('bookings')"><i>▦</i><span>Kelola<br>Reservasi</span></button>
    <button onclick="go('guests')"><i>♙</i><span>Data<br>Tamu</span></button>
  </section>` : `<section class="quick-actions"><button onclick="go('report')"><i>📈</i><span>Lihat<br>Laporan</span></button></section>`}
  <div class="dashboard-greeting"><div><h3>Dashboard Overview</h3><p>${new Date().toLocaleDateString('id-ID', { dateStyle: 'full' })}</p></div></div>
  <div class="stats">
   <div class="card stat"><span>Reservasi Bulan Ini</span><b data-n="${s.totalBookings}">0</b></div>
   <div class="card stat"><span>Tingkat Hunian</span><b data-n="${s.occupancy}" data-s="%">0</b><div class="bar"><i id="occ"></i></div></div>
   <div class="card stat"><span>Tamu Menginap</span><b data-n="${s.guestsInHouse}">0</b></div>
   <div class="card stat"><span>Pendapatan Bulan Ini</span><b data-n="${s.revenueMonth}" data-r="1" style="font-size:1.5rem">0</b></div>
   <div class="card stat"><span>Staf Aktif</span><b data-n="${s.staff}">0</b></div></div>
  <div class="grid2"><div class="card"><h4>Pendapatan 6 Bulan Terakhir</h4>${lineChart(s.revenue)}</div><div class="card"><h4>Reservasi per Tipe Kamar</h4>${donut(s.byType)}</div></div>
  <div class="grid2b"><div class="card"><h4>Kedatangan Hari Ini</h4><div class="list">${s.arrivals.map((a) => `<div><span>${esc(a.guest_name)}</span><small>Kamar ${a.room_number} · ${esc(a.room_type)}</small></div>`).join('') || '<p class="empty">Tidak ada kedatangan.</p>'}</div></div>
  <div class="card"><h4>Keberangkatan Hari Ini</h4><div class="list">${s.departures.map((a) => `<div><span>${esc(a.guest_name)}</span><small>Kamar ${a.room_number} · ${fmtD(a.check_out)}</small></div>`).join('') || '<p class="empty">Tidak ada keberangkatan.</p>'}</div></div></div>`;
  $$('[data-n]', v).forEach((el) => countUp(el, +el.dataset.n, (x) => (el.dataset.r ? rp(x) : x + (el.dataset.s || ''))));
  setTimeout(() => { const bar = $('#occ'); if (bar) bar.style.width = s.occupancy + '%'; }, 100);
}

async function bookings(v) {
  const all = await api('/api/bookings'); let f = 'all';
  const draw = () => {
    const rows = all.filter((b) => f === 'all' || b.status === f);
    $('#bt').innerHTML = rows.map((b) => `<tr><td>#${b.id}</td><td>${esc(b.guest_name)}<br><small style="color:var(--mut)">${esc(b.phone)}</small></td><td>${b.room_number} <small style="color:var(--mut)">${esc(b.room_type)}</small></td>
    <td>${fmtD(b.check_in)} → ${fmtD(b.check_out)}</td>    <td>${rp(b.total)}<br><small style="color:var(--mut)">Terbayar ${rp(b.paid)}</small></td><td><span class="st ${b.status}">${STAT[b.status]}</span></td>
    <td>${can('admin', 'resepsionis') ? `${b.status === 'booked' ? `<button class="ab" data-a="checked_in" data-id="${b.id}">Check-in</button>${b.paid === 0 ? `<button class="ab d" data-a="cancelled" data-id="${b.id}">Batal</button>` : ''}` : ''}${b.status === 'checked_in' ? `<button class="ab" data-a="checked_out" data-id="${b.id}">Check-out</button>` : ''}${['booked', 'checked_in'].includes(b.status) && b.paid < b.total ? `<button class="ab pb" data-id="${b.id}" data-total="${b.total}" data-paid="${b.paid}">Bayar</button>` : ''}` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">Belum ada data.</td></tr>';
    $$('.ab:not(.pb)', v).forEach((x) => (x.onclick = async () => { try { await api('/api/bookings/' + x.dataset.id, 'PATCH', { status: x.dataset.a }); toast('Status diperbarui'); bookings(v); } catch (e) { toast(e.message); } }));
    $$('.pb', v).forEach((button) => (button.onclick = () => {
      const balance = Number(button.dataset.total) - Number(button.dataset.paid);
      modal(`<h3>Catat Pembayaran</h3><p>Sisa tagihan: <b>${rp(balance)}</b></p><form id="paymentForm">
        <label>Jumlah pembayaran<input name="amount" type="number" min="1" max="${balance}" step="1" value="${balance}" required></label>
        <label>Metode<select name="method" required><option value="cash">Tunai</option><option value="transfer">Transfer</option><option value="card">Kartu</option></select></label>
        <label>Referensi (opsional)<input name="reference" maxlength="120"></label><p class="err" id="paymentError"></p>
        <div class="acts"><button type="button" class="btn ghost sm" onclick="closeModal()">Batal</button><button class="btn gold sm">Simpan Pembayaran</button></div></form>`);
      $('#paymentForm').onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api('/api/bookings/' + button.dataset.id + '/payments', 'POST', formData(e.target));
          closeModal(); toast('Pembayaran dicatat'); bookings(v);
        } catch (error) { $('#paymentError').textContent = error.message; }
      };
    }));
  };
  v.innerHTML = head('Reservasi', `${all.length} data reservasi`, `<select id="bf"><option value="all">Semua status</option>${Object.entries(STAT).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>${can('admin', 'resepsionis') ? '<button class="btn gold sm" id="nb">+ Reservasi Baru</button>' : ''}`) +
    `<div class="card tw"><table><thead><tr><th>ID</th><th>Tamu</th><th>Kamar</th><th>Tanggal</th><th>Total</th><th>Status</th><th></th></tr></thead><tbody id="bt"></tbody></table></div>`;
  $('#bf').onchange = (e) => { f = e.target.value; draw(); }; draw();
  if ($('#nb')) $('#nb').onclick = async () => {
    const tomorrow = (date) => {
      const d = new Date(`${date}T00:00:00`);
      d.setDate(d.getDate() + 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const checkIn = iso();
    const checkOut = iso(2);
    modal(`<h3>Reservasi Baru</h3><form id="bf2"><label>Nama Tamu<input name="guest_name" required></label>
    <div class="row2"><label>Telepon<input name="phone"></label><label>Email<input type="email" name="email"></label></div>
    <label>Kamar<select name="room_id" id="bookingRoom" required disabled><option value="">Memeriksa ketersediaan...</option></select></label>
    <div class="row2"><label>Check-in<input type="date" name="check_in" value="${checkIn}" min="${checkIn}" required></label><label>Check-out<input type="date" name="check_out" value="${checkOut}" min="${tomorrow(checkIn)}" required></label></div>
    <label>Jumlah Tamu<input type="number" name="guests" value="2" min="1" required></label><div class="err" id="be" aria-live="polite"></div>
    <div class="acts"><button type="button" class="btn ghost sm" onclick="closeModal()">Batal</button><button type="submit" class="btn gold sm" id="saveBooking" disabled>Simpan</button></div></form>`);
    const form = $('#bf2');
    const roomSelect = $('#bookingRoom');
    const checkInInput = form.elements.check_in;
    const checkOutInput = form.elements.check_out;
    const guestInput = form.elements.guests;
    const error = $('#be');
    const saveButton = $('#saveBooking');
    let requestId = 0;
    roomSelect.onchange = () => { saveButton.disabled = !roomSelect.value; };
    const refreshRooms = async () => {
      const currentRequest = ++requestId;
      const from = checkInInput.value, to = checkOutInput.value, guests = Number(guestInput.value);
      roomSelect.disabled = true;
      saveButton.disabled = true;
      if (!from || !to || to <= from || !Number.isInteger(guests) || guests < 1) {
        roomSelect.innerHTML = '<option value="">Periksa tanggal dan jumlah tamu</option>';
        error.textContent = 'Check-out harus setelah check-in dan jumlah tamu minimal 1.';
        return;
      }
      roomSelect.innerHTML = '<option value="">Memeriksa ketersediaan...</option>';
      error.textContent = 'Memeriksa ketersediaan kamar...';
      try {
        const query = new URLSearchParams({ from, to });
        const available = await api('/api/rooms/public?' + query.toString());
        if (currentRequest !== requestId || $('#overlay').hidden) return;
        const suitable = available.filter((room) => room.free !== false && room.capacity >= guests);
        roomSelect.innerHTML = suitable.length
          ? `<option value="" selected disabled>Pilih kamar yang tersedia</option>${suitable.map((room) => `<option value="${room.id}">${esc(room.number)} · ${esc(room.type)} · ${rp(room.price)} (maks ${room.capacity})</option>`).join('')}`
          : '<option value="">Tidak ada kamar tersedia</option>';
        roomSelect.disabled = suitable.length === 0;
        saveButton.disabled = true;
        error.textContent = suitable.length ? 'Pilih kamar yang tersedia untuk tanggal ini.' : 'Tidak ada kamar dengan kapasitas sesuai pada tanggal tersebut.';
      } catch (loadError) {
        if (currentRequest !== requestId || $('#overlay').hidden) return;
        roomSelect.innerHTML = '<option value="">Ketersediaan tidak dapat dimuat</option>';
        error.textContent = loadError.message;
      }
    };
    checkInInput.onchange = () => {
      checkOutInput.min = tomorrow(checkInInput.value);
      if (checkOutInput.value <= checkInInput.value) checkOutInput.value = checkOutInput.min;
      refreshRooms();
    };
    checkOutInput.onchange = refreshRooms;
    guestInput.onchange = refreshRooms;
    await refreshRooms();
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!roomSelect.value) {
        error.textContent = 'Pilih kamar yang tersedia terlebih dahulu.';
        return;
      }
      try { await api('/api/bookings', 'POST', formData(form)); closeModal(); toast('Reservasi dibuat'); bookings(v); }
      catch (saveError) { error.textContent = saveError.message; }
    };
  };
}

async function rooms(v) {
  const list = await api('/api/rooms');
  v.innerHTML = head('Kamar', `${list.length} kamar terdaftar`, can('admin') ? '<button class="btn gold sm" id="nr">+ Tambah Kamar</button>' : '') +
    `<div class="rooms" style="max-width:none">${list.map((r) => { const st = r.status === 'maintenance' ? ['wa', 'Maintenance'] : r.occupied ? ['no', 'Terisi'] : ['ok', 'Kosong'];
      return `<div class="rc in"><div class="pic" style="height:100px">${ICON[r.type] || '🛏'}</div><div class="bd"><div style="display:flex;justify-content:space-between"><h3>${r.number} · ${esc(r.type)}</h3><span class="pill ${st[0]}">${st[1]}</span></div>
      <p>${esc(r.description)}</p><div style="display:flex;justify-content:space-between;align-items:center"><span class="price">${rp(r.price)}</span>
      <span>${can('admin', 'resepsionis') ? `<button class="ab" data-e="${r.id}">${can('admin') ? 'Edit' : 'Ubah Status'}</button>` : ''}${can('admin') ? `<button class="ab d" data-d="${r.id}">Hapus</button>` : ''}</span></div></div></div>`; }).join('')}</div>`;
  const form = (r = {}) => {
    const receptionist = me.role === 'resepsionis', dis = receptionist ? 'disabled' : '';
    modal(`<h3>${receptionist ? 'Ubah Status Kamar' : `${r.id ? 'Edit' : 'Tambah'} Kamar`}</h3><form id="rf"><div class="row2"><label>Nomor<input name="number" value="${esc(r.number)}" ${dis} required></label><label>Tipe<input name="type" value="${esc(r.type)}" ${dis} required></label></div>
    <div class="row2"><label>Harga/malam<input type="number" name="price" value="${r.price || ''}" ${dis} required></label><label>Kapasitas<input type="number" name="capacity" value="${r.capacity || 2}" ${dis}></label></div>
    <label>Deskripsi<textarea name="description" rows="2" ${dis}>${esc(r.description)}</textarea></label>
    <label>Status<select name="status"><option value="available" ${r.status !== 'maintenance' ? 'selected' : ''}>Tersedia</option><option value="maintenance" ${r.status === 'maintenance' ? 'selected' : ''}>Maintenance</option></select></label>
    <div class="err" id="re"></div><div class="acts"><button type="button" class="btn ghost sm" onclick="closeModal()">Batal</button><button class="btn gold sm">Simpan</button></div></form>`);
    $('#rf').onsubmit = async (e) => { e.preventDefault(); const d = formData(e.target); try { await api(r.id ? '/api/rooms/' + r.id : '/api/rooms', r.id ? 'PUT' : 'POST', d); closeModal(); toast('Kamar disimpan'); rooms(v); } catch (x) { $('#re').textContent = x.message; } };
  };
  if ($('#nr')) $('#nr').onclick = () => form();
  $$('[data-e]', v).forEach((b) => (b.onclick = () => form(list.find((r) => r.id == b.dataset.e))));
  $$('[data-d]', v).forEach((b) => (b.onclick = async () => { if (!confirm('Hapus kamar ini?')) return; try { await api('/api/rooms/' + b.dataset.d, 'DELETE'); toast('Kamar dihapus'); rooms(v); } catch (e) { toast(e.message); } }));
}

async function guests(v) {
  const l = await api('/api/guests');
  v.innerHTML = head('Tamu', `${l.length} tamu terdaftar`) + `<div class="card tw"><table><thead><tr><th>Nama</th><th>Telepon</th><th>Email</th><th>Menginap</th><th>Total Belanja</th></tr></thead><tbody>${l.map((g) => `<tr><td>${esc(g.name)}</td><td>${esc(g.phone)}</td><td>${esc(g.email)}</td><td>${g.stays}×</td><td>${rp(g.spent)}</td></tr>`).join('')}</tbody></table></div>`;
}

async function report(v) {
  const s = await api('/api/stats');
  v.innerHTML = head('Laporan', 'Ringkasan kinerja hotel', '<a class="btn gold sm" href="/api/report.csv">⭳ Unduh CSV</a>') +
    `<div class="stats"><div class="card stat"><span>Pendapatan Bulan Ini</span><b style="font-size:1.5rem">${rp(s.revenueMonth)}</b></div><div class="card stat"><span>Hunian</span><b>${s.occupancy}%</b></div><div class="card stat"><span>Kamar Terisi</span><b>${s.occupiedRooms}/${s.totalRooms}</b></div></div>
    <div class="grid2"><div class="card"><h4>Tren Pendapatan</h4>${lineChart(s.revenue)}</div><div class="card"><h4>Komposisi Tipe Kamar</h4>${donut(s.byType)}</div></div>`;
}

async function users(v) {
  const l = await api('/api/users');
  v.innerHTML = head('Pengguna', 'Kelola akun staf', '<button class="btn gold sm" id="nu">+ Tambah Pengguna</button>') +
    `<div class="card tw"><table><thead><tr><th>Nama</th><th>Username</th><th>Peran</th><th></th></tr></thead><tbody>${l.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.username)}</td><td>${ROLE[u.role]}</td><td>${u.id !== me.id ? `<button class="ab d" data-d="${u.id}">Hapus</button>` : '<small>(Anda)</small>'}</td></tr>`).join('')}</tbody></table></div>`;
  $('#nu').onclick = () => {
    modal(`<h3>Tambah Pengguna</h3><form id="uf"><label>Nama<input name="name" required></label><div class="row2"><label>Username<input name="username" required></label><label>Password<input type="password" name="password" minlength="6" required></label></div>
    <label>Peran<select name="role"><option value="resepsionis">Resepsionis</option><option value="manager">Manager</option><option value="admin">Admin</option></select></label><div class="err" id="ue"></div>
    <div class="acts"><button type="button" class="btn ghost sm" onclick="closeModal()">Batal</button><button class="btn gold sm">Simpan</button></div></form>`);
    $('#uf').onsubmit = async (e) => { e.preventDefault(); try { await api('/api/users', 'POST', formData(e.target)); closeModal(); toast('Pengguna ditambahkan'); users(v); } catch (x) { $('#ue').textContent = x.message; } };
  };
  $$('[data-d]', v).forEach((b) => (b.onclick = async () => { if (!confirm('Hapus pengguna ini?')) return; try { await api('/api/users/' + b.dataset.d, 'DELETE'); toast('Dihapus'); users(v); } catch (e) { toast(e.message); } }));
}

api('/api/me').then((u) => { if (u) { me = u; } });
