import mysql from 'mysql2/promise';

async function run() {
  const c = await mysql.createConnection({host:'103.103.22.7', user:'root', password:'BsmCabang321??', database:'hrd'});
  const [res] = await c.query(`
    SELECT b.dt AS tanggal, i.alasan AS ijin_alasan, i.keterangan AS ijin_keterangan,
    b.jam_in, b.jam_out
    FROM (
      SELECT d.dt, e1.kar_nik,
        MIN(CASE WHEN e.status_absen = 1 THEN e.tanggal END) AS jam_in,
        MAX(CASE WHEN e.status_absen IN (1,2) THEN e.tanggal END) AS jam_out
      FROM (
        SELECT DATE('2026-11-21') AS dt UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 1 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 2 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 3 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 4 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 5 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 6 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 7 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 8 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 9 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 10 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 11 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 12 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 13 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 14 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 15 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 16 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 17 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 18 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 19 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 20 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 21 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 22 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 23 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 24 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 25 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 26 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 27 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 28 DAY) UNION ALL
        SELECT DATE_ADD('2026-11-21', INTERVAL 29 DAY)
      ) d
      CROSS JOIN (SELECT '20012026001' AS kar_nik) e1
      LEFT JOIN tkaryawan x ON x.kar_nik = e1.kar_nik
      LEFT JOIN tunit z ON z.kd_unit = x.kar_kd_unit
      LEFT JOIN tabsensitampung e 
        ON ((z.kd_unit = '20' AND e.tanggal_kerja = d.dt) OR (z.kd_unit <> '20' AND COALESCE(e.tanggal_kerja, DATE(e.tanggal)) = d.dt))
        AND e.kar_nik = e1.kar_nik
      GROUP BY d.dt, e1.kar_nik
    ) b
    LEFT JOIN tijin i ON i.kar_nik = '20012026001' AND DATE(i.tanggal) = b.dt
    ORDER BY b.dt
  `);
  console.log(res);
  await c.end();
}
run().catch(console.error);
