import mysql from 'mysql2/promise';

async function run() {
  const c = await mysql.createConnection({
    host: '103.103.22.7',
    port: 3306,
    user: 'root',
    password: 'BsmCabang321??',
    database: 'hrd'
  });

  // Let's check tgaji_bulanan or tgajibulananroti or tabsensifix for Bayu Cahya Riyadi
  const niks = ['20012026001', '20012026007'];

  console.log('--- tgaji_bulanan ---');
  for (const nik of niks) {
    const [rows] = await c.query("SELECT * FROM tgaji_bulanan WHERE kar_nik = ?", [nik]);
    console.log(`tgaji_bulanan for ${nik}:`, rows);
  }

  console.log('--- tgajibulananroti ---');
  for (const nik of niks) {
    const [rows] = await c.query("SELECT * FROM tgajibulananroti WHERE gb_nik = ?", [nik]);
    console.log(`tgajibulananroti for ${nik}:`, rows);
  }

  console.log('--- tabsensifix ---');
  for (const nik of niks) {
    const [rows] = await c.query("SELECT * FROM tabsensifix WHERE abs_nik = ? AND abs_tanggal BETWEEN '2026-11-21' AND '2026-12-20'", [nik]);
    console.log(`tabsensifix for ${nik}:`, rows.length, rows);
  }

  console.log('--- tabsensi ---');
  for (const nik of niks) {
    const [rows] = await c.query("SELECT * FROM tabsensi WHERE kar_nik = ? AND tanggal BETWEEN '2026-11-21' AND '2026-12-20'", [nik]);
    console.log(`tabsensi for ${nik}:`, rows.length);
  }

  await c.end();
}

run().catch(console.error);
