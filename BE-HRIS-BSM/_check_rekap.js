import mysql from 'mysql2/promise';

async function run() {
  const c = await mysql.createConnection({
    host: '103.103.22.7',
    port: 3306,
    user: 'root',
    password: 'BsmCabang321??',
    database: 'hrd'
  });

  const [res] = await c.query('CALL rekap_absensiv3(?, ?, ?)', ['2026-11-21', '2026-12-20', '%']);
  const rows = res[0];
  const bayu = rows.find(r => r.Nik === '20012026001');
  console.log('Rekap absensiv3 for Bayu:', bayu);

  await c.end();
}

run().catch(console.error);
