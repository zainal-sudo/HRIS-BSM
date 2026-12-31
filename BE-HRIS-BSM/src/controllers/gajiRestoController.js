import pool from '../config/database.js'
import { success, error } from '../helpers/response.js'
import { smtpTransporter, kirimSlipPdf } from '../helpers/smtp.js'
import { normalizeNik } from '../helpers/koperasi.js'
import { getJumlahAbsensiByNik, rentangCutoffGaji } from '../helpers/dataPribadi.js'

/**
 * PROSES GAJI RESTO (unit 16 - Wedangan Roso Tresno)
 * Mengikuti alur Proses Gaji Roti, dengan tambahan potongan kasbon.
 *
 *   - Karyawan aktif unit 16 (Wedangan Roso Tresno)
 *   - Absensi dari rekap_absensiv2 difilter ke NIK unit 16
 *   - Lembur per jam = gaji pokok / 208 * 1.5
 *   - Gaji per hari = gaji pokok / 26 (tanpa pembulatan agar total sesuai)
 *   - Total = gaji per hari * masuk + lembur - punishment + koreksi - kasbon
 *     (untuk jabatan LEADER: gapok + lembur + koreksi - kasbon)
 */

const SQL_LEMBUR_PER_JAM = '(k.kar_gaji_pokok / 208 * 1.5)'

// Gaji per hari memakai gapok / 26 langsung supaya hasil sama dengan
// perhitungan contoh gaji resto (mis. 1.850.000 / 26 * 27).
const SQL_GAJI_PER_HARI = `(CASE
    WHEN COALESCE(k.kar_gaji_pokok, 0) <> 0 THEN k.kar_gaji_pokok / 26
    ELSE COALESCE(k.kar_gaji_per_hari, 0)
  END)`

const CEK_LEADER = (jabatan) => String(jabatan || '').toUpperCase().includes('LEADER')

/** Ubah apa pun jadi angka, nilai kosong/rusak -> 0 */
const num = (v) => {
    const n = Number(v)
    return isNaN(n) ? 0 : n
}

/**
 * 'HH:MM:SS' -> jam desimal.
 * Setara fungsi TimeToHours() di bantu\Ulib.pas (h + m/60 + s/3600).
 */
function timeToHours(value) {
    const parts = String(value || '').split(':')
    if (parts.length === 0 || String(value || '').trim() === '') return 0
    const h = num(parts[0])
    const m = num(parts[1])
    const s = num(parts[2])
    return h + m / 60 + s / 3600
}

/** Hitung total bayar satu baris (termasuk potongan kasbon) */
function hitungTotal({ jabatan, gapok, lembur, gajiperhari, masuk, punishment, koreksi, kasbon }) {
    const potKasbon = Math.max(0, num(kasbon))
    if (CEK_LEADER(jabatan)) {
        return num(gapok) + num(lembur) + num(koreksi) - potKasbon
    }
    return num(lembur) + num(gajiperhari) * num(masuk) - num(punishment) + num(koreksi) - potKasbon
}

/**
 * GET /api/gaji-resto/karyawan?start_date=&end_date=
 * Daftar karyawan aktif unit Wedangan Roso Tresno -> dasar grid proses gaji.
 */
export const getKaryawanResto = async (req, res, next) => {
    try {
        const startDate = String(req.query.start_date || '').trim()
        const endDate = String(req.query.end_date || '').trim()
        const params = []
        let filterMasuk = ''
        if (endDate) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
                return error(res, 'Format end_date harus YYYY-MM-DD', 400)
            }
            filterMasuk = 'AND (k.kar_tgl_masuk IS NULL OR k.kar_tgl_masuk <= ?)'
            params.push(endDate)
        }
        const hitungAbsensi = !!startDate && !!endDate
            && /^\d{4}-\d{2}-\d{2}$/.test(startDate)
            && startDate <= endDate

        const [rows] = await pool.query(
            `SELECT
        k.kar_nik AS nik,
        k.kar_nama AS nama,
        COALESCE(k.kar_nik_ktp, '') AS ktp,
        COALESCE(k.kar_anak, 0) AS jmlanak,
        COALESCE(k.kar_status, '') AS status,
        COALESCE(k.kar_pengecualian, 0) AS pengecualian,
        j.nm_jabat AS jabatan,
        u.nm_unit AS unit,
        COALESCE(k.kar_gaji_pokok, 0) AS gapok,
        COALESCE(${SQL_GAJI_PER_HARI}, 0) AS gajiperhari,
        COALESCE(${SQL_LEMBUR_PER_JAM}, 0) AS lemburperjam,
        COALESCE(k.kar_no_rekening, '') AS rekening,
        COALESCE(k.kar_email, '') AS email
      FROM tkaryawan k
      LEFT JOIN tjabatan j ON j.kd_jabat = k.kar_kd_jabat
      LEFT JOIN tunit u ON u.kd_unit = k.kar_kd_unit
      WHERE k.kar_status_aktif = 1
        AND u.kd_unit = '16'
        ${filterMasuk}
      ORDER BY k.kar_nik`,
            params
        )

        const absensiMap = hitungAbsensi
            ? await getJumlahAbsensiByNik(pool, rows.map((r) => r.nik), startDate, endDate)
            : new Map()
        const data = rows.map((r) => ({
            ...r,
            pengecualian: num(r.pengecualian) === 1 ? 1 : 0,
            jmlabsensi: absensiMap.get(normalizeNik(r.nik)) ?? 0,
        }))

        success(res, data, `${data.length} karyawan aktif unit Resto dimuat`)

    } catch (err) {
        next(err)
    }
}

/**
 * GET /api/gaji-resto/absensi?start_date=&end_date=&cabang=
 * Rekap absensi dari stored procedure rekap_absensiv2, disaring hanya
 * karyawan unit Resto.
 */
export const getAbsensiResto = async (req, res, next) => {
    try {
        const startDate = req.query.start_date
        const endDate = req.query.end_date

        if (!startDate || !endDate) {
            return error(res, 'Rentang tanggal absensi wajib diisi', 400)
        }
        if (startDate > endDate) {
            return error(res, 'Tanggal awal tidak boleh melewati tanggal akhir', 400)
        }

        const cabang = String(req.query.cabang || '16')

        const [nikRows] = await pool.query(
            `SELECT k.kar_nik AS nik
       FROM tkaryawan k
       JOIN tunit u ON u.kd_unit = k.kar_kd_unit
       WHERE u.kd_unit = '16'`
        )
        const nikResto = new Set(nikRows.map((r) => String(r.nik).trim()))

        const [result] = await pool.query('CALL rekap_absensiv2(?, ?, ?)', [startDate, endDate, cabang])
        const allRows = (Array.isArray(result?.[0]) ? result[0] : (Array.isArray(result) ? result : []))
            .filter((r) => r && nikResto.has(String(r.Nik).trim()))

        const absensiMap = await getJumlahAbsensiByNik(pool, [...nikResto], startDate, endDate)

        const data = allRows.map((r) => ({
            nik: r.Nik,
            nama: r.Nama,
            jabatan: r.Jabatan,
            unit: r.Cabang,
            hari: num(r.Hari),
            masuk: num(r.Masuk),
            terlambat: num(r.Terlambat),
            potonggaji: num(r.Potong_Gaji),
            jamlembur: timeToHours(r.TotalJamLembur),
            jmlabsensi: absensiMap.get(normalizeNik(r.Nik)) ?? 0,
            keterangan: r.Keterangan || '',
        }))

        success(res, data, `Absensi ${data.length} karyawan Resto dalam periode ${startDate} s/d ${endDate}`)

    } catch (err) {
        next(err)
    }
}

/**
 * GET /api/gaji-resto?periode=&tahun=
 * Data gaji resto yang sudah tersimpan pada satu periode.
 */
export const getGajiResto = async (req, res, next) => {
    try {
        const periode = parseInt(req.query.periode)
        const tahun = parseInt(req.query.tahun)

        if (!periode || periode < 1 || periode > 12) {
            return error(res, 'Periode (bulan) tidak valid', 400)
        }
        if (!tahun || tahun < 2000 || tahun > 2100) {
            return error(res, 'Tahun tidak valid', 400)
        }

        const [rows] = await pool.query(
            `SELECT
        g.gb_nik AS nik,
        g.gb_nama AS nama,
        COALESCE(k.kar_nik_ktp, '') AS ktp,
        COALESCE(k.kar_anak, 0) AS jmlanak,
        COALESCE(k.kar_status, '') AS status,
        COALESCE(k.kar_pengecualian, 0) AS pengecualian,
        COALESCE(g.gb_jabatan, j.nm_jabat, '') AS jabatan,
        COALESCE(u.nm_unit, '') AS unit,
        COALESCE(g.gb_hari, 0) AS hari,
        COALESCE(g.gb_masuk, 0) AS masuk,
        COALESCE(g.gb_potonggaji, 0) AS potonggaji,
        COALESCE(g.gb_jamlembur, 0) AS jamlembur,
        COALESCE(g.gb_gajiperhari, 0) AS gajiperhari,
        COALESCE(g.gb_gapok, 0) AS gapok,
        COALESCE(g.gb_lemburperjam, 0) AS lemburperjam,
        COALESCE(g.gb_lembur, 0) AS lembur,
        COALESCE(g.gb_punishment, 0) AS punishment,
        COALESCE(g.gb_koreksi, 0) AS koreksi,
        COALESCE(g.gb_kasbon, 0) AS kasbon,
        COALESCE(k.kar_no_rekening, '') AS rekening,
        COALESCE(k.kar_email, '') AS email
      FROM tgajibulananresto g
      LEFT JOIN tkaryawan k ON k.kar_nik = g.gb_nik
      LEFT JOIN tjabatan j ON j.kd_jabat = k.kar_kd_jabat
      LEFT JOIN tunit u ON u.kd_unit = k.kar_kd_unit
      WHERE g.gb_periode = ? AND g.gb_tahun = ?
      ORDER BY g.gb_nik`,
            [periode, tahun]
        )

        const { startDate, endDate } = rentangCutoffGaji(periode, tahun)
        const absensiMap = await getJumlahAbsensiByNik(pool, rows.map((r) => r.nik), startDate, endDate)
        const data = rows.map((r) => ({
            ...r,
            pengecualian: num(r.pengecualian) === 1 ? 1 : 0,
            jmlabsensi: absensiMap.get(normalizeNik(r.nik)) ?? 0,
            total: hitungTotal(r),
        }))

        success(res, {
            periode,
            tahun,
            rows: data,
            jumlah: data.length,
        }, data.length > 0
            ? `${data.length} data gaji tersimpan untuk periode ${periode}/${tahun}`
            : `Belum ada data gaji untuk periode ${periode}/${tahun}`)

    } catch (err) {
        next(err)
    }
}

/**
 * POST /api/gaji-resto/simpan
 * Simpan hasil proses: hapus dulu periode tsb, lalu insert ulang
 * dalam satu transaksi.
 */
export const simpanGajiResto = async (req, res, next) => {
    const conn = await pool.getConnection()

    try {
        const periode = parseInt(req.body?.periode)
        const tahun = parseInt(req.body?.tahun)
        const rows = Array.isArray(req.body?.rows) ? req.body.rows : []

        if (!periode || periode < 1 || periode > 12) {
            return error(res, 'Periode (bulan) tidak valid', 400)
        }
        if (!tahun || tahun < 2000 || tahun > 2100) {
            return error(res, 'Tahun tidak valid', 400)
        }

        const isi = rows.filter((r) => String(r?.nik || '').trim() !== '')
        if (isi.length === 0) {
            return error(res, 'Tidak ada data untuk disimpan', 400)
        }

        const nikUnique = new Set()
        for (const r of isi) {
            const nik = String(r.nik).trim()
            if (nikUnique.has(nik)) {
                return error(res, `NIK ${nik} muncul lebih dari sekali`, 400)
            }
            nikUnique.add(nik)
        }

        await conn.beginTransaction()

        await conn.query('DELETE FROM tgajibulananresto WHERE gb_periode = ? AND gb_tahun = ?', [periode, tahun])

        const values = isi.map((r) => {
            const gapok = num(r.gapok)
            const gajiperhari = num(r.gajiperhari)
            const lemburperjam = num(r.lemburperjam)
            const jamlembur = num(r.jamlembur)
            const masuk = num(r.masuk)
            const potonggaji = num(r.potonggaji)
            const punishment = num(r.punishment)
            const koreksi = num(r.koreksi)
            const kasbon = Math.max(0, num(r.kasbon))
            const lembur = jamlembur * lemburperjam
            return [
                periode,
                tahun,
                String(r.nik).trim(),
                String(r.nama || ''),
                String(r.jabatan || ''),
                masuk + potonggaji,
                masuk,
                potonggaji,
                jamlembur,
                gajiperhari,
                gapok,
                lemburperjam,
                lembur,
                punishment,
                koreksi,
                kasbon,
            ]
        })

        const CHUNK = 200
        for (let i = 0; i < values.length; i += CHUNK) {
            const slice = values.slice(i, i + CHUNK)
            const placeholders = slice.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')
            await conn.query(
                `INSERT INTO tgajibulananresto
          (gb_periode, gb_tahun, gb_nik, gb_nama, gb_jabatan,
           gb_hari, gb_masuk, gb_potonggaji, gb_jamlembur, gb_gajiperhari,
           gb_gapok, gb_lemburperjam, gb_lembur, gb_punishment, gb_koreksi, gb_kasbon)
        VALUES ${placeholders}`,
                slice.flat()
            )
        }

        await conn.commit()

        success(res, { periode, tahun, jumlah: isi.length },
            `Gaji Resto periode ${periode}/${tahun} berhasil disimpan (${isi.length} karyawan)`)

    } catch (err) {
        await conn.rollback()
        next(err)
    } finally {
        conn.release()
    }
}

/**
 * GET /api/gaji-resto/smtp-test
 * Cek konfigurasi & koneksi SMTP tanpa mengirim email.
 */
export const tesSmtp = async (req, res, next) => {
    try {
        const transporter = smtpTransporter()
        if (!transporter) {
            return error(res, 'Konfigurasi SMTP belum diisi di server (SMTP_HOST/SMTP_USER/SMTP_PASS)', 500)
        }
        await transporter.verify()
        success(res, null, 'Koneksi SMTP OK, siap kirim email')
    } catch (err) {
        next(err)
    }
}

/**
 * POST /api/gaji-resto/kirim-slip
 * Kirim slip gaji (PDF) ke email satu karyawan.
 * Body: { nik, subject, message, filename, pdfBase64 }
 */
export const kirimSlipGaji = async (req, res, next) => {
    try {
        const nik = String(req.body?.nik || '').trim()
        const hasil = await kirimSlipPdf({
            pool,
            nik,
            subject: String(req.body?.subject || '').trim(),
            message: String(req.body?.message || ''),
            filename: String(req.body?.filename || `${nik || 'slip'}.pdf`),
            pdfBase64: String(req.body?.pdfBase64 || ''),
            namaPengirim: 'HRD Wedangan Roso Tresno',
        })
        success(res, hasil, `Slip gaji terkirim ke ${hasil.email}`)
    } catch (err) {
        if (err.statusCode) return error(res, err.message, err.statusCode)
        next(err)
    }
}
