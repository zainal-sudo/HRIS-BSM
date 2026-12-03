import * as XLSX from 'xlsx'
import pool from '../config/database.js'
import { success, error } from '../helpers/response.js'
import {
    num,
    normalizeNik,
    isJenisValid,
    deltaSaldo,
    applySaldoDelta,
    hitungPotonganAnggota,
    JENIS,
    JENIS_LABEL,
    SUMBER,
    SUMBER_LABEL,
} from '../helpers/koperasi.js'

/**
 * MODUL KOPERASI KARYAWAN
 * Database: hrd (server utama).
 *
 * Alur:
 *   1. Import Excel (NIK, Nama, Saldo Simpanan Pokok, Saldo Hutang,
 *      Default Cicilan) -> mengisi master tkoperasi_anggota.
 *   2. Transaksi manual (simpanan, pinjaman, angsuran) -> mengubah saldo
 *      dan dicatat di tkoperasi_transaksi.
 *   3. Proses Gaji (PKRT) mengambil cicilan dari master, lalu saat gaji
 *      disimpan potongan angsuran otomatis masuk buku besar koperasi.
 */

const PAGE_MAX = 200

const toInt = (v, fallback = 0) => {
    const n = parseInt(v, 10)
    return isNaN(n) ? fallback : n
}

function getPaging(req) {
    const page = Math.max(1, toInt(req.query.page, 1))
    const limit = Math.min(PAGE_MAX, Math.max(1, toInt(req.query.limit, 25)))
    return { page, limit, offset: (page - 1) * limit }
}

function tanggalSql(v) {
    const s = String(v || '').trim()
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null
}

const SELECT_ANGGOTA = `
    a.kop_nik              AS nik,
    a.kop_nama             AS nama,
    COALESCE(k.kar_nama, a.kop_nama) AS nama_karyawan,
    COALESCE(u.nm_unit, '') AS unit,
    COALESCE(j.nm_jabat, '') AS jabatan,
    COALESCE(a.kop_saldo_simpanan, 0)  AS simpanan,
    COALESCE(a.kop_saldo_hutang, 0)    AS hutang,
    COALESCE(a.kop_cicilan_bulanan, 0) AS cicilan,
    COALESCE(a.kop_status, 1)          AS status,
    COALESCE(a.kop_keterangan, '')     AS keterangan,
    a.kop_updated_at       AS diperbarui`

const FROM_ANGGOTA = `
    FROM tkoperasi_anggota a
    LEFT JOIN tkaryawan k ON k.kar_nik = a.kop_nik
    LEFT JOIN tunit u ON u.kd_unit = k.kar_kd_unit
    LEFT JOIN tjabatan j ON j.kd_jabat = k.kar_kd_jabat`

/**
 * GET /api/koperasi/summary
 */
export const getSummary = async (req, res, next) => {
    try {
        const [rows] = await pool.query(
            `SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN kop_status = 1 THEN 1 ELSE 0 END) AS aktif,
                SUM(CASE WHEN kop_saldo_hutang > 0 THEN 1 ELSE 0 END) AS berhutang,
                COALESCE(SUM(kop_saldo_simpanan), 0) AS simpanan,
                COALESCE(SUM(kop_saldo_hutang), 0) AS hutang,
                COALESCE(SUM(kop_cicilan_bulanan), 0) AS cicilan
             FROM tkoperasi_anggota`
        )
        success(res, rows[0])
    } catch (err) {
        next(err)
    }
}

/**
 * GET /api/koperasi/anggota?q=&status=&page=&limit=
 */
export const getAnggota = async (req, res, next) => {
    try {
        const { page, limit, offset } = getPaging(req)
        const q = String(req.query.q || '').trim()
        const status = String(req.query.status ?? '').trim()

        const where = []
        const params = []
        if (q) {
            where.push('(a.kop_nik LIKE ? OR a.kop_nama LIKE ? OR k.kar_nama LIKE ?)')
            const like = `%${q}%`
            params.push(like, like, like)
        }
        if (status === '1' || status === '0') {
            where.push('a.kop_status = ?')
            params.push(toInt(status))
        }
        const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''

        const [countRows] = await pool.query(
            `SELECT COUNT(*) AS total,
                    COALESCE(SUM(a.kop_saldo_simpanan), 0) AS simpanan,
                    COALESCE(SUM(a.kop_saldo_hutang), 0) AS hutang,
                    COALESCE(SUM(a.kop_cicilan_bulanan), 0) AS cicilan
             ${FROM_ANGGOTA} ${whereSql}`,
            params
        )
        const total = toInt(countRows[0]?.total)
        const totals = {
            simpanan: num(countRows[0]?.simpanan),
            hutang: num(countRows[0]?.hutang),
            cicilan: num(countRows[0]?.cicilan),
        }

        const [rows] = await pool.query(
            `SELECT ${SELECT_ANGGOTA} ${FROM_ANGGOTA} ${whereSql}
             ORDER BY a.kop_nama
             LIMIT ? OFFSET ?`,
            [...params, limit, offset]
        )

        success(res, {
            rows,
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit)),
            totals,
        }, `${total} anggota koperasi`)
    } catch (err) {
        next(err)
    }
}

/**
 * GET /api/koperasi/anggota/lookup
 * Daftar ringkas untuk dropdown (semua anggota).
 */
export const getLookupAnggota = async (req, res, next) => {
    try {
        const q = String(req.query.q || '').trim()
        const params = []
        let whereSql = 'WHERE a.kop_status = 1'
        if (q) {
            whereSql += ' AND (a.kop_nik LIKE ? OR a.kop_nama LIKE ? OR k.kar_nama LIKE ?)'
            const like = `%${q}%`
            params.push(like, like, like)
        }
        const [rows] = await pool.query(
            `SELECT a.kop_nik AS nik,
                    COALESCE(a.kop_nama, k.kar_nama, '') AS nama,
                    COALESCE(a.kop_saldo_hutang, 0) AS hutang,
                    COALESCE(a.kop_cicilan_bulanan, 0) AS cicilan
             ${FROM_ANGGOTA}
             ${whereSql}
             ORDER BY a.kop_nama
             LIMIT 5000`,
            params
        )
        success(res, rows)
    } catch (err) {
        next(err)
    }
}

/**
 * GET /api/koperasi/anggota/:nik
 */
export const getAnggotaByNik = async (req, res, next) => {
    try {
        const nik = normalizeNik(req.params.nik)
        const [rows] = await pool.query(
            `SELECT ${SELECT_ANGGOTA} ${FROM_ANGGOTA} WHERE a.kop_nik = ?`,
            [nik]
        )
        if (rows.length === 0) {
            return error(res, 'Anggota koperasi tidak ditemukan', 404)
        }
        success(res, rows[0])
    } catch (err) {
        next(err)
    }
}

/**
 * POST /api/koperasi/anggota
 * Body: { nik, nama?, simpanan?, hutang?, cicilan?, keterangan? }
 */
export const createAnggota = async (req, res, next) => {
    const conn = await pool.getConnection()
    try {
        const body = req.body || {}
        const nik = normalizeNik(body.nik)
        if (!nik) return error(res, 'NIK wajib diisi', 400)

        const [cek] = await conn.query(
            'SELECT kop_nik FROM tkoperasi_anggota WHERE kop_nik = ?',
            [nik]
        )
        if (cek.length > 0) {
            return error(res, `NIK ${nik} sudah terdaftar sebagai anggota koperasi`, 409)
        }

        let nama = String(body.nama || '').trim()
        if (!nama) {
            const [kar] = await conn.query(
                'SELECT kar_nama FROM tkaryawan WHERE kar_nik = ? LIMIT 1',
                [nik]
            )
            nama = String(kar[0]?.kar_nama || '').trim()
        }
        if (!nama) return error(res, 'Nama anggota wajib diisi', 400)

        const simpanan = Math.max(0, num(body.simpanan))
        const hutang = Math.max(0, num(body.hutang))
        const cicilan = Math.max(0, num(body.cicilan))
        const keterangan = String(body.keterangan || '').trim() || null

        await conn.beginTransaction()
        await conn.query(
            `INSERT INTO tkoperasi_anggota
                (kop_nik, kop_nama, kop_saldo_simpanan, kop_saldo_hutang,
                 kop_cicilan_bulanan, kop_saldo_awal_simpanan, kop_saldo_awal_hutang,
                 kop_status, kop_keterangan)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
            [nik, nama, simpanan, hutang, cicilan, simpanan, hutang, keterangan]
        )
        await conn.commit()

        success(res, { nik }, `Anggota ${nama} berhasil ditambahkan`, 201)
    } catch (err) {
        try { await conn.rollback() } catch { /* abaikan */ }
        next(err)
    } finally {
        conn.release()
    }
}

/**
 * PUT /api/koperasi/anggota/:nik
 * Body: { nama?, simpanan?, hutang?, cicilan?, status?, keterangan? }
 *
 * Saldo yang dikirim dianggap saldo berjalan terbaru. Saldo awal
 * (opening) dihitung ulang dari total mutasi yang sudah ada supaya buku
 * besar tetap konsisten.
 */
export const updateAnggota = async (req, res, next) => {
    const conn = await pool.getConnection()
    try {
        const nik = normalizeNik(req.params.nik)
        const body = req.body || {}

        await conn.beginTransaction()
        const [rows] = await conn.query(
            'SELECT * FROM tkoperasi_anggota WHERE kop_nik = ? FOR UPDATE',
            [nik]
        )
        if (rows.length === 0) {
            await conn.rollback()
            return error(res, 'Anggota koperasi tidak ditemukan', 404)
        }
        const lama = rows[0]

        const [mutasi] = await conn.query(
            `SELECT
                COALESCE(SUM(CASE
                    WHEN kop_jenis IN ('SIMPANAN_POKOK','SIMPANAN_WAJIB','SIMPANAN_SUKARELA') THEN kop_jumlah
                    WHEN kop_jenis = 'PENARIKAN_SIMPANAN' THEN -kop_jumlah
                    ELSE 0 END), 0) AS dsimpanan,
                COALESCE(SUM(CASE
                    WHEN kop_jenis = 'PINJAMAN' THEN kop_jumlah
                    WHEN kop_jenis = 'ANGSURAN' THEN -kop_jumlah
                    ELSE 0 END), 0) AS dhutang
             FROM tkoperasi_transaksi WHERE kop_nik = ?`,
            [nik]
        )
        const dsimpanan = num(mutasi[0]?.dsimpanan)
        const dhutang = num(mutasi[0]?.dhutang)

        const nama = body.nama !== undefined
            ? String(body.nama).trim()
            : String(lama.kop_nama || '')
        if (!nama) {
            await conn.rollback()
            return error(res, 'Nama anggota tidak boleh kosong', 400)
        }

        const saldoSimpanan = body.simpanan !== undefined && body.simpanan !== null && body.simpanan !== ''
            ? num(body.simpanan)
            : num(lama.kop_saldo_simpanan)
        const saldoHutang = body.hutang !== undefined && body.hutang !== null && body.hutang !== ''
            ? num(body.hutang)
            : num(lama.kop_saldo_hutang)
        const cicilan = body.cicilan !== undefined && body.cicilan !== null && body.cicilan !== ''
            ? Math.max(0, num(body.cicilan))
            : num(lama.kop_cicilan_bulanan)
        const status = body.status !== undefined ? (toInt(body.status) ? 1 : 0) : toInt(lama.kop_status, 1)
        const keterangan = body.keterangan !== undefined
            ? (String(body.keterangan || '').trim() || null)
            : lama.kop_keterangan

        await conn.query(
            `UPDATE tkoperasi_anggota
                SET kop_nama = ?,
                    kop_saldo_simpanan = ?,
                    kop_saldo_hutang = ?,
                    kop_saldo_awal_simpanan = ?,
                    kop_saldo_awal_hutang = ?,
                    kop_cicilan_bulanan = ?,
                    kop_status = ?,
                    kop_keterangan = ?
              WHERE kop_nik = ?`,
            [
                nama,
                saldoSimpanan,
                saldoHutang,
                saldoSimpanan - dsimpanan,
                saldoHutang - dhutang,
                cicilan,
                status,
                keterangan,
                nik,
            ]
        )
        await conn.commit()

        success(res, { nik }, `Data anggota ${nama} berhasil disimpan`)
    } catch (err) {
        try { await conn.rollback() } catch { /* abaikan */ }
        next(err)
    } finally {
        conn.release()
    }
}

/**
 * DELETE /api/koperasi/anggota/:nik  (nonaktifkan)
 */
export const deleteAnggota = async (req, res, next) => {
    try {
        const nik = normalizeNik(req.params.nik)
        const [result] = await pool.query(
            'UPDATE tkoperasi_anggota SET kop_status = 0 WHERE kop_nik = ?',
            [nik]
        )
        if (result.affectedRows === 0) {
            return error(res, 'Anggota koperasi tidak ditemukan', 404)
        }
        success(res, { nik }, 'Anggota koperasi dinonaktifkan')
    } catch (err) {
        next(err)
    }
}

/**
 * GET /api/koperasi/transaksi
 * Filter: nik, jenis, sumber, periode, tahun, dari, sampai, q, page, limit
 */
export const getTransaksi = async (req, res, next) => {
    try {
        const { page, limit, offset } = getPaging(req)
        const where = []
        const params = []

        const nik = normalizeNik(req.query.nik)
        if (nik) {
            where.push('t.kop_nik = ?')
            params.push(nik)
        }
        const jenis = String(req.query.jenis || '').trim()
        if (jenis) {
            where.push('t.kop_jenis = ?')
            params.push(jenis)
        }
        const sumber = String(req.query.sumber || '').trim()
        if (sumber) {
            where.push('t.kop_sumber = ?')
            params.push(sumber)
        }
        const periode = toInt(req.query.periode)
        if (periode) {
            where.push('t.kop_periode = ?')
            params.push(periode)
        }
        const tahun = toInt(req.query.tahun)
        if (tahun) {
            where.push('t.kop_tahun = ?')
            params.push(tahun)
        }
        const dari = tanggalSql(req.query.dari)
        if (dari) {
            where.push('t.kop_tanggal >= ?')
            params.push(dari)
        }
        const sampai = tanggalSql(req.query.sampai)
        if (sampai) {
            where.push('t.kop_tanggal <= ?')
            params.push(sampai)
        }
        const q = String(req.query.q || '').trim()
        if (q) {
            where.push('(t.kop_nik LIKE ? OR a.kop_nama LIKE ? OR k.kar_nama LIKE ? OR t.kop_keterangan LIKE ?)')
            const like = `%${q}%`
            params.push(like, like, like, like)
        }
        const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''

        const [countRows] = await pool.query(
            `SELECT COUNT(*) AS total
               FROM tkoperasi_transaksi t
               LEFT JOIN tkoperasi_anggota a ON a.kop_nik = t.kop_nik
               LEFT JOIN tkaryawan k ON k.kar_nik = t.kop_nik
             ${whereSql}`,
            params
        )
        const total = toInt(countRows[0]?.total)

        const [rows] = await pool.query(
            `SELECT
                t.kop_trx_id AS id,
                t.kop_nik AS nik,
                COALESCE(a.kop_nama, k.kar_nama, '') AS nama,
                t.kop_tanggal AS tanggal,
                t.kop_periode AS periode,
                t.kop_tahun AS tahun,
                t.kop_jenis AS jenis,
                t.kop_jumlah AS jumlah,
                t.kop_sumber AS sumber,
                COALESCE(t.kop_ref, '') AS ref,
                COALESCE(t.kop_keterangan, '') AS keterangan,
                t.kop_created_at AS dibuat
               FROM tkoperasi_transaksi t
               LEFT JOIN tkoperasi_anggota a ON a.kop_nik = t.kop_nik
               LEFT JOIN tkaryawan k ON k.kar_nik = t.kop_nik
             ${whereSql}
             ORDER BY t.kop_tanggal DESC, t.kop_trx_id DESC
             LIMIT ? OFFSET ?`,
            [...params, limit, offset]
        )

        const [totalRows] = await pool.query(
            `SELECT
                COALESCE(SUM(CASE WHEN t.kop_jenis IN ('SIMPANAN_POKOK','SIMPANAN_WAJIB','SIMPANAN_SUKARELA') THEN t.kop_jumlah ELSE 0 END), 0) AS simpanan,
                COALESCE(SUM(CASE WHEN t.kop_jenis = 'PENARIKAN_SIMPANAN' THEN t.kop_jumlah ELSE 0 END), 0) AS penarikan,
                COALESCE(SUM(CASE WHEN t.kop_jenis = 'PINJAMAN' THEN t.kop_jumlah ELSE 0 END), 0) AS pinjaman,
                COALESCE(SUM(CASE WHEN t.kop_jenis = 'ANGSURAN' THEN t.kop_jumlah ELSE 0 END), 0) AS angsuran
               FROM tkoperasi_transaksi t
               LEFT JOIN tkoperasi_anggota a ON a.kop_nik = t.kop_nik
               LEFT JOIN tkaryawan k ON k.kar_nik = t.kop_nik
             ${whereSql}`,
            params
        )

        const data = rows.map((r) => ({
            ...r,
            jenis_label: JENIS_LABEL[r.jenis] || r.jenis,
            sumber_label: SUMBER_LABEL[r.sumber] || r.sumber,
        }))

        success(res, {
            rows: data,
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit)),
            ringkasan: totalRows[0] || {},
        }, `${total} transaksi koperasi`)
    } catch (err) {
        next(err)
    }
}

/**
 * POST /api/koperasi/transaksi
 * Body: { nik, tanggal?, jenis, jumlah, keterangan? }
 */
export const createTransaksi = async (req, res, next) => {
    const conn = await pool.getConnection()
    try {
        const body = req.body || {}
        const nik = normalizeNik(body.nik)
        const jenis = String(body.jenis || '').trim()
        const jumlah = num(body.jumlah)
        const tanggal = tanggalSql(body.tanggal) || new Date().toISOString().slice(0, 10)
        const keterangan = String(body.keterangan || '').trim() || null

        if (!nik) return error(res, 'Anggota wajib dipilih', 400)
        if (!isJenisValid(jenis)) return error(res, 'Jenis transaksi tidak valid', 400)
        if (jumlah <= 0) return error(res, 'Jumlah harus lebih dari 0', 400)

        await conn.beginTransaction()
        const [anggota] = await conn.query(
            'SELECT kop_nama, kop_saldo_simpanan, kop_saldo_hutang FROM tkoperasi_anggota WHERE kop_nik = ? FOR UPDATE',
            [nik]
        )
        if (anggota.length === 0) {
            await conn.rollback()
            return error(res, 'Anggota koperasi tidak ditemukan', 404)
        }
        const a = anggota[0]

        if (jenis === JENIS.ANGSURAN && jumlah > num(a.kop_saldo_hutang)) {
            await conn.rollback()
            return error(res, `Angsuran melebihi saldo hutang (sisa ${num(a.kop_saldo_hutang).toLocaleString('id-ID')})`, 400)
        }
        if (jenis === JENIS.PENARIKAN_SIMPANAN && jumlah > num(a.kop_saldo_simpanan)) {
            await conn.rollback()
            return error(res, `Penarikan melebihi saldo simpanan (sisa ${num(a.kop_saldo_simpanan).toLocaleString('id-ID')})`, 400)
        }

        const delta = deltaSaldo(jenis, jumlah)
        await conn.query(
            `INSERT INTO tkoperasi_transaksi
                (kop_nik, kop_tanggal, kop_periode, kop_tahun, kop_jenis,
                 kop_jumlah, kop_sumber, kop_ref, kop_keterangan)
             VALUES (?, ?, NULL, NULL, ?, ?, 'MANUAL', NULL, ?)`,
            [nik, tanggal, jenis, jumlah, keterangan]
        )
        await applySaldoDelta(conn, nik, delta)
        await conn.commit()

        success(res, { nik, jenis, jumlah }, 'Transaksi koperasi berhasil disimpan', 201)
    } catch (err) {
        try { await conn.rollback() } catch { /* abaikan */ }
        next(err)
    } finally {
        conn.release()
    }
}

/**
 * DELETE /api/koperasi/transaksi/:id
 * Transaksi dari potong gaji tidak boleh dihapus manual (harus simpan ulang
 * proses gaji periode terkait).
 */
export const deleteTransaksi = async (req, res, next) => {
    const conn = await pool.getConnection()
    try {
        const id = toInt(req.params.id)
        await conn.beginTransaction()
        const [rows] = await conn.query(
            'SELECT * FROM tkoperasi_transaksi WHERE kop_trx_id = ? FOR UPDATE',
            [id]
        )
        if (rows.length === 0) {
            await conn.rollback()
            return error(res, 'Transaksi tidak ditemukan', 404)
        }
        const trx = rows[0]
        if (trx.kop_sumber === SUMBER.GAJI) {
            await conn.rollback()
            return error(res, 'Transaksi potong gaji tidak dapat dihapus. Simpan ulang Proses Gaji periode tersebut.', 400)
        }

        const delta = deltaSaldo(trx.kop_jenis, trx.kop_jumlah)
        if (delta) {
            await applySaldoDelta(conn, trx.kop_nik, {
                simpanan: -delta.simpanan,
                hutang: -delta.hutang,
            })
        }
        await conn.query('DELETE FROM tkoperasi_transaksi WHERE kop_trx_id = ?', [id])
        await conn.commit()

        success(res, { id }, 'Transaksi koperasi dihapus')
    } catch (err) {
        try { await conn.rollback() } catch { /* abaikan */ }
        next(err)
    } finally {
        conn.release()
    }
}

/**
 * GET /api/koperasi/potongan?periode=&tahun=&unit=
 * Daftar potongan angsuran yang disarankan untuk periode gaji.
 */
export const getPotongan = async (req, res, next) => {
    try {
        const periode = toInt(req.query.periode)
        const tahun = toInt(req.query.tahun)
        const unit = String(req.query.unit || '').trim()

        const params = []
        let whereSql = 'WHERE a.kop_status = 1 AND a.kop_saldo_hutang > 0'
        if (unit) {
            whereSql += ' AND k.kar_kd_unit = ?'
            params.push(unit)
        }

        const [rows] = await pool.query(
            `SELECT
                a.kop_nik AS nik,
                COALESCE(a.kop_nama, k.kar_nama, '') AS nama,
                COALESCE(u.nm_unit, '') AS unit,
                COALESCE(j.nm_jabat, '') AS jabatan,
                COALESCE(a.kop_cicilan_bulanan, 0) AS cicilan,
                COALESCE(a.kop_saldo_hutang, 0) AS hutang
             ${FROM_ANGGOTA}
             ${whereSql}
             ORDER BY a.kop_nama`,
            params
        )

        const data = rows.map((r) => ({
            ...r,
            potongan: hitungPotonganAnggota(r),
        }))
        const total = data.reduce((s, r) => s + r.potongan, 0)

        success(res, { periode, tahun, rows: data, total })
    } catch (err) {
        next(err)
    }
}

/**
 * POST /api/koperasi/import
 * multipart/form-data: file=xlsx, mode=merge|reset
 *
 * Format yang dibaca: sheet pertama, header berisi kolom Nama, Saldo
 * simpanan pokok, Saldo Hutang, Default Cicilan, NIK.
 */
export const importExcel = async (req, res, next) => {
    const conn = await pool.getConnection()
    try {
        if (!req.file?.buffer) {
            return error(res, 'File Excel wajib diupload (field: file)', 400)
        }
        const mode = String(req.body?.mode || 'merge').toLowerCase() === 'reset' ? 'reset' : 'merge'

        const wb = XLSX.read(req.file.buffer, { type: 'buffer' })
        const sheetName = wb.SheetNames.find((n) => /sheet\s*1/i.test(n)) || wb.SheetNames[0]
        if (!sheetName) return error(res, 'File Excel tidak memiliki sheet', 400)

        const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], {
            header: 1,
            defval: null,
            raw: true,
        })
        if (rows.length < 2) return error(res, 'File Excel kosong / tidak ada data', 400)

        // Cari baris header (maks. 15 baris pertama).
        let headerIdx = -1
        let idx = { nik: -1, nama: -1, simpanan: -1, hutang: -1, cicilan: -1 }
        for (let i = 0; i < Math.min(rows.length, 15); i++) {
            const row = rows[i] || []
            const temp = { nik: -1, nama: -1, simpanan: -1, hutang: -1, cicilan: -1 }
            for (let c = 0; c < row.length; c++) {
                const t = String(row[c] ?? '').toLowerCase().trim()
                if (!t) continue
                if (temp.nik === -1 && t.includes('nik')) temp.nik = c
                else if (temp.nama === -1 && t.includes('nama')) temp.nama = c
                else if (temp.simpanan === -1 && t.includes('simpanan')) temp.simpanan = c
                else if (temp.hutang === -1 && (t.includes('hutang') || t.includes('pinjaman'))) temp.hutang = c
                else if (temp.cicilan === -1 && (t.includes('cicilan') || t.includes('angsuran'))) temp.cicilan = c
            }
            if (temp.nik !== -1 && (temp.simpanan !== -1 || temp.hutang !== -1)) {
                headerIdx = i
                idx = temp
                break
            }
        }
        if (headerIdx === -1) {
            return error(res, 'Header tidak dikenali. Pastikan ada kolom NIK dan Saldo simpanan pokok / Saldo Hutang.', 400)
        }

        const dataMap = new Map()
        for (let i = headerIdx + 1; i < rows.length; i++) {
            const row = rows[i] || []
            const nik = normalizeNik(row[idx.nik])
            if (!nik) continue
            const nama = idx.nama >= 0 ? String(row[idx.nama] ?? '').trim() : ''
            dataMap.set(nik, {
                nik,
                nama,
                simpanan: idx.simpanan >= 0 ? Math.max(0, num(row[idx.simpanan])) : 0,
                hutang: idx.hutang >= 0 ? Math.max(0, num(row[idx.hutang])) : 0,
                cicilan: idx.cicilan >= 0 ? Math.max(0, num(row[idx.cicilan])) : 0,
            })
        }

        const list = [...dataMap.values()]
        if (list.length === 0) {
            return error(res, 'Tidak ada baris dengan NIK yang valid', 400)
        }

        await conn.beginTransaction()

        if (mode === 'reset') {
            await conn.query('DELETE FROM tkoperasi_transaksi')
            await conn.query('DELETE FROM tkoperasi_anggota')
        }

        const [existingRows] = await conn.query('SELECT kop_nik FROM tkoperasi_anggota')
        const existing = new Set(existingRows.map((r) => String(r.kop_nik).trim()))

        // Total mutasi per NIK (untuk menyetel opening balance saat merge).
        const mutasiMap = new Map()
        if (mode === 'merge') {
            const [mutasi] = await conn.query(
                `SELECT kop_nik,
                    COALESCE(SUM(CASE
                        WHEN kop_jenis IN ('SIMPANAN_POKOK','SIMPANAN_WAJIB','SIMPANAN_SUKARELA') THEN kop_jumlah
                        WHEN kop_jenis = 'PENARIKAN_SIMPANAN' THEN -kop_jumlah
                        ELSE 0 END), 0) AS dsimpanan,
                    COALESCE(SUM(CASE
                        WHEN kop_jenis = 'PINJAMAN' THEN kop_jumlah
                        WHEN kop_jenis = 'ANGSURAN' THEN -kop_jumlah
                        ELSE 0 END), 0) AS dhutang
                 FROM tkoperasi_transaksi GROUP BY kop_nik`
            )
            for (const m of mutasi) {
                mutasiMap.set(String(m.kop_nik).trim(), {
                    dsimpanan: num(m.dsimpanan),
                    dhutang: num(m.dhutang),
                })
            }
        }

        let inserted = 0
        let updated = 0
        for (const r of list) {
            const mut = mutasiMap.get(r.nik) || { dsimpanan: 0, dhutang: 0 }
            const openingSimpanan = r.simpanan - mut.dsimpanan
            const openingHutang = r.hutang - mut.dhutang

            await conn.query(
                `INSERT INTO tkoperasi_anggota
                    (kop_nik, kop_nama, kop_saldo_simpanan, kop_saldo_hutang,
                     kop_cicilan_bulanan, kop_saldo_awal_simpanan, kop_saldo_awal_hutang,
                     kop_status, kop_keterangan)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'Import koperasi')
                 ON DUPLICATE KEY UPDATE
                    kop_nama = VALUES(kop_nama),
                    kop_saldo_simpanan = VALUES(kop_saldo_simpanan),
                    kop_saldo_hutang = VALUES(kop_saldo_hutang),
                    kop_cicilan_bulanan = VALUES(kop_cicilan_bulanan),
                    kop_saldo_awal_simpanan = VALUES(kop_saldo_awal_simpanan),
                    kop_saldo_awal_hutang = VALUES(kop_saldo_awal_hutang),
                    kop_status = 1`,
                [
                    r.nik,
                    r.nama || r.nik,
                    r.simpanan,
                    r.hutang,
                    r.cicilan,
                    openingSimpanan,
                    openingHutang,
                ]
            )
            if (existing.has(r.nik)) updated += 1
            else inserted += 1
        }

        // Cek NIK yang tidak ada di master karyawan (tetap diimport, hanya info).
        const niks = list.map((r) => r.nik)
        const [karRows] = await conn.query(
            'SELECT kar_nik FROM tkaryawan WHERE kar_nik IN (?)',
            [niks]
        )
        const karSet = new Set(karRows.map((r) => String(r.kar_nik).trim()))
        const missingKaryawan = niks.filter((n) => !karSet.has(n))

        await conn.commit()

        success(res, {
            sheet: sheetName,
            mode,
            total: list.length,
            inserted,
            updated,
            missingKaryawan,
        }, `Import koperasi selesai: ${inserted} baru, ${updated} diperbarui dari ${list.length} baris`)
    } catch (err) {
        try { await conn.rollback() } catch { /* abaikan */ }
        next(err)
    } finally {
        conn.release()
    }
}
