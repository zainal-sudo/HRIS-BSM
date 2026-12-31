-- =====================================================================
--  MODUL GAJI RESTO (unit 16 - Wedangan Roso Tresno)
--  Rujukan alur: Proses Gaji Roti (tgajibulananroti)
--  Tambahan: kolom gb_kasbon (potongan kasbon per periode)
--
--  Rumus:
--    gaji per hari = gaji pokok / 26
--    lembur/jam    = gaji pokok / 208 * 1.5
--    total         = gaji per hari * masuk + lembur - punishment + koreksi - kasbon
--
--  Tidak destructive: aman dijalankan berkali-kali.
-- =====================================================================

CREATE TABLE IF NOT EXISTS tgajibulananresto (
  gb_periode       INT          NOT NULL,
  gb_tahun         INT          NOT NULL,
  gb_nik           VARCHAR(30)  NOT NULL,
  gb_nama          VARCHAR(100) DEFAULT NULL,
  gb_hari          DOUBLE       DEFAULT NULL,
  gb_masuk         DOUBLE       DEFAULT NULL,
  gb_potonggaji    DOUBLE       DEFAULT NULL,
  gb_jamlembur     DOUBLE       DEFAULT NULL,
  gb_gajiperhari   DOUBLE       DEFAULT NULL,
  gb_gapok         DOUBLE       DEFAULT NULL,
  gb_lemburperjam  DOUBLE       DEFAULT NULL,
  gb_lembur        DOUBLE       DEFAULT NULL,
  gb_punishment    DOUBLE       DEFAULT NULL,
  gb_koreksi       DECIMAL(15,2) DEFAULT 0.00,
  gb_kasbon        DOUBLE       DEFAULT 0,
  gb_jabatan       VARCHAR(100) DEFAULT NULL,
  PRIMARY KEY (gb_nik, gb_periode, gb_tahun)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

INSERT INTO tmenu
  (MEN_NAMA, MEN_NAMA2, MEN_KETERANGAN, men_modul, men_icon, men_route, men_parent_id, men_order)
SELECT
  'frmSettingGajiResto', 'Setting Gaji Resto', 'Gapok & gaji/hari resto', 1,
  'pi pi-wallet', '/master/setting-gaji-resto', 1, 10
WHERE NOT EXISTS (
  SELECT 1 FROM tmenu WHERE men_route = '/master/setting-gaji-resto'
);

INSERT INTO tmenu
  (MEN_NAMA, MEN_NAMA2, MEN_KETERANGAN, men_modul, men_icon, men_route, men_parent_id, men_order)
SELECT
  'frmProsesGajiResto', 'Proses Gaji Resto', 'Gaji resto + potongan kasbon', 1,
  'pi pi-wallet', '/transaksi/proses-gaji-resto', 2, 11
WHERE NOT EXISTS (
  SELECT 1 FROM tmenu WHERE men_route = '/transaksi/proses-gaji-resto'
);
