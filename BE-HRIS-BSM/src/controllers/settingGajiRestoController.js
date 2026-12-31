import pool from '../config/database.js'
import { success, error } from '../helpers/response.js'

/**
 * SETTING GAJI RESTO (unit 16 - Wedangan Roso Tresno)
 * Hanya 2 kolom di tkaryawan yang diatur:
 *  - kar_gaji_pokok     : boleh diedit (gapok)
 *  - kar_gaji_per_hari  : READ ONLY, rumus kar_gaji_pokok / 26
 *
 * Disimpan tanpa pembulatan (double) supaya perhitungan gaji harian
 * di Proses Gaji Resto sesuai dengan contoh gaji (gapok / 26 * masuk).
 */

const HARI_BULAN = 26

const num = (v) => {
    const n = Number(v)
    return isNaN(n) ? 0 : n
}

/**
 * GET /api/setting-gaji-resto/unit
 * Daftar unit Resto untuk dropdown filter.
 */
export const getUnitSettingGajiResto = async (req, res, next) => {
    try {
        const [rows] = await pool.query(
            `SELECT kd_unit AS kode, nm_unit AS nama
       FROM tunit
       WHERE kd_unit = '16'
       ORDER BY nm_unit`
        )
        success(res, rows)
    } catch (err) {
        next(err)
    }
}

/**
 * GET /api/setting-gaji-resto?unit=
 * Grid karyawan aktif unit Resto.
 */
export const getSettingGajiResto = async (req, res, next) => {
    try {
        const unit = String(req.query.unit ?? '').trim()

        const params = []
        let filterUnit = ''
        if (unit) {
            filterUnit = 'AND k.kar_kd_unit = ?'
            params.push(unit)
        }

        const [rows] = await pool.query(
            `SELECT
        k.kar_nik AS nik,
        k.kar_nama AS nama,
        COALESCE(j.nm_jabat, '') AS jabatan,
        COALESCE(u.nm_unit, '') AS unit,
        COALESCE(k.kar_sistem_gaji, '') AS sistemgaji,
        COALESCE(k.kar_gaji_pokok, 0) AS gapok,
        COALESCE(ROUND(k.kar_gaji_pokok / ${HARI_BULAN}, 2), 0) AS gajiperhari
      FROM tkaryawan k
      LEFT JOIN tjabatan j ON j.kd_jabat = k.kar_kd_jabat
      LEFT JOIN tunit u ON u.kd_unit = k.kar_kd_unit
      WHERE k.kar_status_aktif = 1
        AND u.kd_unit = '16'
        ${filterUnit}
      ORDER BY k.kar_nama`,
            params
        )

        success(res, rows, `${rows.length} karyawan dimuat`)

    } catch (err) {
        next(err)
    }
}

/**
 * PUT /api/setting-gaji-resto
 * Simpan gapok; kar_gaji_per_hari dihitung ulang di server.
 * Body: { rows: [{ nik, gapok }] }
 */
export const saveSettingGajiResto = async (req, res, next) => {
    const conn = await pool.getConnection()

    try {
        const { rows } = req.body || {}

        if (!Array.isArray(rows) || rows.length === 0) {
            return error(res, 'Data rows tidak boleh kosong', 400)
        }

        const list = rows
            .filter((r) => r && String(r.nik ?? '').trim() !== '')
            .map((r) => ({
                nik: String(r.nik).trim(),
                gapok: num(r.gapok),
            }))

        if (list.length === 0) {
            return error(res, 'Tidak ada NIK valid untuk disimpan', 400)
        }

        await conn.beginTransaction()

        for (const r of list) {
            await conn.query(
                `UPDATE tkaryawan
        SET kar_gaji_pokok = ?,
            kar_gaji_per_hari = ? / ${HARI_BULAN}
        WHERE kar_nik = ?
          AND kar_status_aktif = 1
          AND kar_kd_unit = '16'`,
                [r.gapok, r.gapok, r.nik]
            )
        }

        await conn.commit()

        success(res, { updated: list.length }, `${list.length} data setting gaji resto berhasil disimpan`)

    } catch (err) {
        try { await conn.rollback() } catch { /* abaikan */ }
        next(err)
    } finally {
        conn.release()
    }
}
