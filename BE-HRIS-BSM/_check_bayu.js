import mysql from 'mysql2/promise';

async function run() {
  const c = await mysql.createConnection({
    host: '103.103.22.7',
    port: 3306,
    user: 'root',
    password: 'BsmCabang321??',
    database: 'hrd'
  });

  const [karyawan] = await c.query("SELECT * FROM karyawan WHERE kar_nama LIKE '%BAYU%'");
  console.log('Karyawan:', karyawan);

  const [tables] = await c.query("SHOW TABLES");
  const tableNames = tables.map(t => Object.values(t)[0]);
  console.log('Tables:', tableNames);

  for (const t of tableNames) {
    if (t.toLowerCase().includes('absen') || t.toLowerCase().includes('rekap') || t.toLowerCase().includes('gaji') || t.toLowerCase().includes('hadir')) {
      const [cols] = await c.query(`SHOW COLUMNS FROM \`${t}\``);
      console.log(`Table ${t} columns:`, cols.map(col => col.Field));
    }
  }

  await c.end();
}

run().catch(console.error);
