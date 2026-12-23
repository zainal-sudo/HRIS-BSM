import { normalizeNik } from './koperasi.js'

/**
 * Ambil data pribadi karyawan (NIK KTP, jumlah anak, status perkawinan)
 * dari database utama (VPS) untuk sekumpulan NIK.
 * Dipakai modul Proses Gaji BSM & N3 karena tabel tkaryawan di server
 * 192.168.194.33 tidak menyimpan kolom kar_nik_ktp / kar_anak / kar_status.
 *
 * @param {object} db   pool/connection database utama
 * @param {Array}  niks daftar NIK
 * @returns {Map<string, {ktp:string, jmlanak:number, status:string, pengecualian:number}>}
 */
export async function getDataPribadiByNik(db, niks = []) {
    const map = new Map()
    const list = [...new Set(niks.map(normalizeNik).filter(Boolean))]
    const CHUNK = 500

    for (let i = 0; i < list.length; i += CHUNK) {
        const slice = list.slice(i, i + CHUNK)
        const [rows] = await db.query(
            `SELECT kar_nik, kar_nik_ktp, kar_anak, kar_status, kar_pengecualian
               FROM tkaryawan
              WHERE kar_nik IN (?)`,
            [slice]
        )
        for (const r of rows) {
            map.set(normalizeNik(r.kar_nik), {
                ktp: r.kar_nik_ktp || '',
                jmlanak: Number(r.kar_anak) || 0,
                status: r.kar_status || '',
                pengecualian: Number(r.kar_pengecualian) === 1 ? 1 : 0,
            })
        }
    }

    return map
}

/** Rentang cutoff gaji: 21 bulan sebelumnya s/d 20 bulan terpilih. */
export function rentangCutoffGaji(periode, tahun) {
    const blnLalu = new Date(tahun, periode - 2, 1)
    const startDate = `${blnLalu.getFullYear()}-${String(blnLalu.getMonth() + 1).padStart(2, '0')}-21`
    const endDate = `${tahun}-${String(periode).padStart(2, '0')}-20`
    return { startDate, endDate }
}

/**
 * Hitung jumlah hari absensi (tanggal unik) per NIK dari tabsensitampung
 * dalam rentang tanggal tertentu, mengikuti aturan tanggal rekap_absensiv3:
 *   - unit 20 (PKRT) : tanggal_kerja
 *   - unit lain      : COALESCE(tanggal_kerja, DATE(tanggal))
 *
 * @param {object} db        pool/connection database utama
 * @param {Array}  niks      daftar NIK
 * @param {string} startDate YYYY-MM-DD
 * @param {string} endDate   YYYY-MM-DD
 * @returns {Map<string, number>}
 */
export async function getJumlahAbsensiByNik(db, niks = [], startDate, endDate) {
    const map = new Map()
    if (!startDate || !endDate) return map

    const list = [...new Set(niks.map(normalizeNik).filter(Boolean))]
    const CHUNK = 500
    const tglExpr = "CASE WHEN z.kd_unit = '20' THEN e.tanggal_kerja ELSE COALESCE(e.tanggal_kerja, DATE(e.tanggal)) END"

    for (let i = 0; i < list.length; i += CHUNK) {
        const slice = list.slice(i, i + CHUNK)
        const [rows] = await db.query(
            `SELECT e.kar_nik AS nik,
                    COUNT(DISTINCT ${tglExpr}) AS jumlah
               FROM tabsensitampung e
               LEFT JOIN tkaryawan x ON x.kar_nik = e.kar_nik
               LEFT JOIN tunit z ON z.kd_unit = x.kar_kd_unit
              WHERE e.kar_nik IN (?)
                AND e.kar_nik <> ''
                AND ${tglExpr} BETWEEN ? AND ?
              GROUP BY e.kar_nik`,
            [slice, startDate, endDate]
        )
        for (const r of rows) {
            map.set(normalizeNik(r.nik), Number(r.jumlah) || 0)
        }
    }

    return map
}
