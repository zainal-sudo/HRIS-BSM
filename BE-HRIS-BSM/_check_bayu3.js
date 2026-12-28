import mysql from 'mysql2/promise';

async function run() {
  const c = await mysql.createConnection({
    host: '103.103.22.7',
    port: 3306,
    user: 'root',
    password: 'BsmCabang321??',
    database: 'hrd'
  });

  const [rows] = await c.query("SELECT * FROM tabsensi WHERE kar_nik = '20012026001' AND tanggal BETWEEN '2026-11-21' AND '2026-12-20' ORDER BY tanggal");
  console.log('Absensi Bayu (20012026001):');
  rows.forEach(r => console.log(r.tanggal, r.status_absen, r.customer));

  // Let's also check other tables like tijin or rekap absensi controllers
  const [ijin] = await c.query("SELECT * FROM tijin WHERE kar_nik = '20012026001'");
  console.log('Izin:', ijin);

  await c.end();
}

run().catch(console.error);
