-- =====================================================================
--  MODUL KOPERASI KARYAWAN
--  Database: hrd (server utama, config/database.js)
--
--  Menyimpan saldo simpanan & hutang anggota koperasi serta buku besar
--  (ledger) transaksi. Nilai cicilan bulanan dipakai oleh Proses Gaji
--  (mulai dari PKRT) sebagai potongan "angsuran" yang otomatis mengurangi
--  saldo hutang anggota.
--
--  Tidak destructive: aman dijalankan berkali-kali.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Master anggota & saldo berjalan
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tkoperasi_anggota (
  kop_nik                 VARCHAR(30)  NOT NULL                  COMMENT 'NIK karyawan (relasi tkaryawan.kar_nik)',
  kop_nama                VARCHAR(150) NOT NULL                  COMMENT 'Nama anggota (snapshot dari Excel / karyawan)',
  kop_saldo_simpanan      DOUBLE       NOT NULL DEFAULT 0        COMMENT 'Saldo simpanan pokok berjalan',
  kop_saldo_hutang        DOUBLE       NOT NULL DEFAULT 0        COMMENT 'Sisa hutang / pinjaman berjalan',
  kop_cicilan_bulanan     DOUBLE       NOT NULL DEFAULT 0        COMMENT 'Cicilan tetap per bulan (dipotong dari gaji)',
  kop_saldo_awal_simpanan DOUBLE       NOT NULL DEFAULT 0        COMMENT 'Saldo awal simpanan (opening balance)',
  kop_saldo_awal_hutang   DOUBLE       NOT NULL DEFAULT 0        COMMENT 'Saldo awal hutang (opening balance)',
  kop_status              TINYINT      NOT NULL DEFAULT 1        COMMENT '1 = aktif, 0 = nonaktif',
  kop_keterangan          VARCHAR(255) DEFAULT NULL,
  kop_created_at          DATETIME     DEFAULT CURRENT_TIMESTAMP,
  kop_updated_at          DATETIME     DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (kop_nik),
  KEY ix_kop_anggota_nama (kop_nama),
  KEY ix_kop_anggota_status (kop_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Master anggota koperasi & saldo berjalan';

-- ---------------------------------------------------------------------
-- 2. Buku besar transaksi koperasi
--    Jenis:
--      SIMPANAN_POKOK / SIMPANAN_WAJIB / SIMPANAN_SUKARELA -> menambah simpanan
--      PENARIKAN_SIMPANAN                                 -> mengurangi simpanan
--      PINJAMAN                                           -> menambah hutang
--      ANGSURAN                                           -> mengurangi hutang
--
--    Sumber:
--      IMPORT = hasil import Excel (tidak dipakai untuk ledger)
--      MANUAL = input manual dari menu Transaksi
--      GAJI   = potongan otomatis saat Proses Gaji disimpan
--
--    Unique (nik, periode, tahun, jenis, sumber) mencegah potongan gaji
--    tercatat dua kali pada periode yang sama. Transaksi manual memakai
--    periode/tahun NULL sehingga tidak bentrok.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tkoperasi_transaksi (
  kop_trx_id     BIGINT       NOT NULL AUTO_INCREMENT,
  kop_nik        VARCHAR(30)  NOT NULL,
  kop_tanggal    DATE         NOT NULL,
  kop_periode    TINYINT      DEFAULT NULL                COMMENT 'bulan 1-12 (khusus potongan gaji)',
  kop_tahun      SMALLINT     DEFAULT NULL                COMMENT 'tahun (khusus potongan gaji)',
  kop_jenis      VARCHAR(30)  NOT NULL,
  kop_jumlah     DOUBLE       NOT NULL DEFAULT 0,
  kop_sumber     VARCHAR(20)  NOT NULL DEFAULT 'MANUAL',
  kop_ref        VARCHAR(100) DEFAULT NULL                COMMENT 'modul asal, mis. PKRT',
  kop_keterangan VARCHAR(255) DEFAULT NULL,
  kop_created_at DATETIME     DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (kop_trx_id),
  UNIQUE KEY uq_kop_trx_gaji (kop_nik, kop_periode, kop_tahun, kop_jenis, kop_sumber),
  KEY ix_kop_trx_nik (kop_nik),
  KEY ix_kop_trx_periode (kop_periode, kop_tahun),
  KEY ix_kop_trx_jenis (kop_jenis),
  KEY ix_kop_trx_sumber (kop_sumber)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Buku besar transaksi koperasi';

-- ---------------------------------------------------------------------
-- 3. Menu aplikasi (sidebar diambil dari tmenu)
--    1 = Master, 2 = Transaksi
-- ---------------------------------------------------------------------
INSERT INTO tmenu
  (MEN_NAMA, MEN_NAMA2, MEN_KETERANGAN, men_modul, men_icon, men_route, men_parent_id, men_order)
SELECT
  'frmKoperasiAnggota', 'Koperasi - Anggota', 'Saldo anggota koperasi', 1,
  'pi pi-users', '/master/koperasi-anggota', 1, 9
WHERE NOT EXISTS (
  SELECT 1 FROM tmenu WHERE men_route = '/master/koperasi-anggota'
);

INSERT INTO tmenu
  (MEN_NAMA, MEN_NAMA2, MEN_KETERANGAN, men_modul, men_icon, men_route, men_parent_id, men_order)
SELECT
  'frmKoperasiTransaksi', 'Koperasi - Transaksi', 'Simpanan, pinjaman & angsuran', 1,
  'pi pi-wallet', '/transaksi/koperasi', 2, 9
WHERE NOT EXISTS (
  SELECT 1 FROM tmenu WHERE men_route = '/transaksi/koperasi'
);
