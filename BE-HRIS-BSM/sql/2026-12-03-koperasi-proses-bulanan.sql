-- =====================================================================
--  MENU KOPERASI - PROSES BULANAN (UD Bina Sarana Medika & PT Kalirejo Makmur)
--  Database: hrd (server utama)
--  Idempoten: aman dijalankan berkali-kali.
-- =====================================================================

INSERT INTO tmenu
  (MEN_NAMA, MEN_NAMA2, MEN_KETERANGAN, men_modul, men_icon, men_route, men_parent_id, men_order)
SELECT
  'frmKoperasiProses',
  'Koperasi - Proses Bulanan',
  'Proses bulanan unit non-gaji',
  1,
  'pi pi-wallet',
  '/transaksi/koperasi-proses',
  2,
  10
WHERE NOT EXISTS (
  SELECT 1 FROM tmenu WHERE men_route = '/transaksi/koperasi-proses'
);

-- Salin hak akses dari menu Koperasi - Transaksi untuk user non-pusat
INSERT INTO thakuser (HAK_USER_KODE, HAK_MEN_ID, hak_men_insert, hak_men_edit, hak_men_delete)
SELECT h.HAK_USER_KODE, m_new.MEN_ID, h.hak_men_insert, h.hak_men_edit, h.hak_men_delete
  FROM thakuser h
  JOIN tmenu m_old ON m_old.MEN_ID = h.HAK_MEN_ID AND m_old.men_route = '/transaksi/koperasi'
  JOIN tmenu m_new ON m_new.men_route = '/transaksi/koperasi-proses'
 WHERE NOT EXISTS (
   SELECT 1 FROM thakuser x
    WHERE x.HAK_USER_KODE = h.HAK_USER_KODE AND x.HAK_MEN_ID = m_new.MEN_ID
 );
