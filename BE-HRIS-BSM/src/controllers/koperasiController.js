import * as XLSX from 'xlsx'
import pool from '../config/database.js'
import { success, error } from '../helpers/response.js'
import { buildOrderBy, applyAllColumnFilters } from '../helpers/browse.js'
import {
    num,
    normalizeNik,
    isJenisValid,
    deltaSaldo,
    applySaldoDelta,
    hitungPotonganAnggota,
    syncTransaksiPeriode,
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

const BROWSE_COLUMNS_ANGGOTA = {
    nik: 'a.kop_nik',
    nama: "COALESCE(NULLIF(k.kar_nama, ''), a.kop_nama)",
    unit: "COALESCE(u.nm_unit, '')",
    jabatan: "COALESCE(j.nm_jabat, '')",
    simpanan: 'COALESCE(a.kop_saldo_simpanan, 0)',
    hutang: 'COALESCE(a.kop_saldo_hutang, 0)',
    cicilan: 'COALESCE(a.kop_cicilan_bulanan, 0)',
    status: 'COALESCE(a.kop_status, 1)',
}
const NUMERIC_COLUMNS_ANGGOTA = new Set(['simpanan', 'hutang', 'cicilan'])

function normStatusKop(value) {
    const s = String(value ?? '').trim().toLowerCase()
    if (!s) return null
    if (s === '0' || s.includes('nonaktif') || s.includes('tidak')) return '0'
    if (s === '1' || s.includes('aktif')) return '1'
    return null
}

/**
 * GET /api/koperasi/anggota?q=&status=&page=&limit=
 */
export const getAnggota = async (req, res, next) => {
    try {
        const { page, limit, offset } = getPaging(req)
        const q = String(req.query.q || '').trim()
        const status = String(req.query.status ?? '').trim()

        let whereClause = 'WHERE 1=1'
        const params = []
        if (q) {
            whereClause += ' AND (a.kop_nik LIKE ? OR a.kop_nama LIKE ? OR k.kar_nama LIKE ?)'
            const like = `%${q}%`
            params.push(like, like, like)
        }
        if (status === '1' || status === '0') {
            whereClause += ' AND COALESCE(a.kop_status, 1) = ?'
            params.push(toInt(status))
        }

        const browseQuery = { ...req.query }
        if (browseQuery.filter_status !== undefined) {
            const v = normStatusKop(browseQuery.filter_status)
            if (v !== null) browseQuery.filter_status = v
            else delete browseQuery.filter_status
        }
        const setKey = browseQuery.filterSet_status !== undefined
            ? 'filterSet_status'
            : browseQuery['filterSet_status[]'] !== undefined ? 'filterSet_status[]' : null
        if (setKey) {
            const raw = browseQuery[setKey]
            const vals = [...new Set((Array.isArray(raw) ? raw : [raw])
                .map(normStatusKop)
                .filter((v) => v !== null))]
            if (vals.length > 0) browseQuery[setKey] = vals
            else delete browseQuery[setKey]
        }

        // ?distinct=<kolom> -> daftar nilai unik untuk popup filter kolom
        if (req.query.distinct && BROWSE_COLUMNS_ANGGOTA[req.query.distinct]) {
            const target = req.query.distinct
            const scoped = applyAllColumnFilters(whereClause, params, browseQuery, BROWSE_COLUMNS_ANGGOTA, target)
            const colExpr = BROWSE_COLUMNS_ANGGOTA[target]
            if (target === 'status') {
                const [drows] = await pool.query(
                    `SELECT DISTINCT CASE WHEN ${colExpr} = 1 THEN 'Aktif' ELSE 'Nonaktif' END AS value
                     ${FROM_ANGGOTA} ${scoped.clause}
                     ORDER BY value`,
                    scoped.params
                )
                return success(res, drows.map((r) => r.value))
            }
            const notEmpty = NUMERIC_COLUMNS_ANGGOTA.has(target)
                ? `${colExpr} IS NOT NULL`
                : `${colExpr} IS NOT NULL AND ${colExpr} <> ''`
            const [drows] = await pool.query(
                `SELECT DISTINCT ${colExpr} AS value
                 ${FROM_ANGGOTA} ${scoped.clause} AND ${notEmpty}
                 ORDER BY value
                 LIMIT 500`,
                scoped.params
            )
            return success(res, drows.map((r) => r.value))
        }

        const filtered = applyAllColumnFilters(whereClause, params, browseQuery, BROWSE_COLUMNS_ANGGOTA)
        const orderBy = buildOrderBy(req.query, BROWSE_COLUMNS_ANGGOTA, 'ORDER BY a.kop_nama ASC')

        const [countRows] = await pool.query(
            `SELECT COUNT(*) AS total,
                    COALESCE(SUM(a.kop_saldo_simpanan), 0) AS simpanan,
                    COALESCE(SUM(a.kop_saldo_hutang), 0) AS hutang,
                    COALESCE(SUM(a.kop_cicilan_bulanan), 0) AS cicilan
             ${FROM_ANGGOTA} ${filtered.clause}`,
            filtered.params
        )
        const total = toInt(countRows[0]?.total)
        const totals = {
            simpanan: num(countRows[0]?.simpanan),
            hutang: num(countRows[0]?.hutang),
            cicilan: num(countRows[0]?.cicilan),
        }

        const [rows] = await pool.query(
            `SELECT ${SELECT_ANGGOTA} ${FROM_ANGGOTA} ${filtered.clause}
             ${orderBy}
             LIMIT ? OFFSET ?`,
            [...filtered.params, limit, offset]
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
                    COALESCE(a.kop_saldo_simpanan, 0) AS simpanan,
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
 * GET /api/koperasi/karyawan/lookup
 * Daftar karyawan aktif dari master tkaryawan yang belum terdaftar
 * sebagai anggota koperasi (bantuan pencarian saat Tambah Anggota).
 */
export const getLookupKaryawan = async (req, res, next) => {
    try {
        const [rows] = await pool.query(
            `SELECT k.kar_nik AS NIK,
                    k.kar_nik_ktp AS NIK_KTP,
                    k.kar_nama AS Nama,
                    COALESCE(u.nm_unit, '') AS Unit
               FROM tkaryawan k
               LEFT JOIN tunit u ON u.kd_unit = k.kar_kd_unit
               LEFT JOIN tkoperasi_anggota kp ON kp.kop_nik = k.kar_nik
              WHERE k.kar_status_aktif = 1
                AND kp.kop_nik IS NULL
              ORDER BY k.kar_nama`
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

const BROWSE_COLUMNS_TRANSAKSI = {
    tanggal: "DATE_FORMAT(t.kop_tanggal, '%Y-%m-%d')",
    nik: 't.kop_nik',
    nama: "COALESCE(NULLIF(a.kop_nama, ''), k.kar_nama, '')",
    jenis: 't.kop_jenis',
    jumlah: 't.kop_jumlah',
    sumber: 't.kop_sumber',
    periode: "CASE WHEN t.kop_periode IS NOT NULL AND t.kop_tahun IS NOT NULL THEN CONCAT(t.kop_periode, '/', t.kop_tahun) ELSE '-' END",
    keterangan: "COALESCE(t.kop_keterangan, '')",
}
const NUMERIC_COLUMNS_TRANSAKSI = new Set(['jumlah'])

function normMapValue(value, labelMap) {
    const s = String(value ?? '').trim()
    if (!s) return null
    if (labelMap[s]) return s
    const lower = s.toLowerCase()
    for (const [code, label] of Object.entries(labelMap)) {
        if (code.toLowerCase() === lower || String(label).toLowerCase() === lower) {
            return code
        }
    }
    return null
}

function normBrowseQueryMap(browseQuery, alias, labelMap) {
    if (browseQuery[`filter_${alias}`] !== undefined) {
        const v = normMapValue(browseQuery[`filter_${alias}`], labelMap)
        if (v !== null) browseQuery[`filter_${alias}`] = v
        else delete browseQuery[`filter_${alias}`]
    }
    const setKey = browseQuery[`filterSet_${alias}`] !== undefined
        ? `filterSet_${alias}`
        : browseQuery[`filterSet_${alias}[]`] !== undefined ? `filterSet_${alias}[]` : null
    if (setKey) {
        const raw = browseQuery[setKey]
        const vals = [...new Set((Array.isArray(raw) ? raw : [raw])
            .map((x) => normMapValue(x, labelMap))
            .filter((v) => v !== null))]
        if (vals.length > 0) browseQuery[setKey] = vals
        else delete browseQuery[setKey]
    }
}

/**
 * GET /api/koperasi/transaksi
 * Filter: nik, jenis, sumber, periode, tahun, dari, sampai, q, page, limit
 */
export const getTransaksi = async (req, res, next) => {
    try {
        const { page, limit, offset } = getPaging(req)
        let whereClause = 'WHERE 1=1'
        const params = []

        const nik = normalizeNik(req.query.nik)
        if (nik) {
            whereClause += ' AND t.kop_nik = ?'
            params.push(nik)
        }
        const jenis = String(req.query.jenis || '').trim()
        if (jenis) {
            whereClause += ' AND t.kop_jenis = ?'
            params.push(jenis)
        }
        const sumber = String(req.query.sumber || '').trim()
        if (sumber) {
            whereClause += ' AND t.kop_sumber = ?'
            params.push(sumber)
        }
        const periode = toInt(req.query.periode)
        if (periode) {
            whereClause += ' AND t.kop_periode = ?'
            params.push(periode)
        }
        const tahun = toInt(req.query.tahun)
        if (tahun) {
            whereClause += ' AND t.kop_tahun = ?'
            params.push(tahun)
        }
        const dari = tanggalSql(req.query.dari)
        if (dari) {
            whereClause += ' AND t.kop_tanggal >= ?'
            params.push(dari)
        }
        const sampai = tanggalSql(req.query.sampai)
        if (sampai) {
            whereClause += ' AND t.kop_tanggal <= ?'
            params.push(sampai)
        }
        const q = String(req.query.q || '').trim()
        if (q) {
            whereClause += ' AND (t.kop_nik LIKE ? OR a.kop_nama LIKE ? OR k.kar_nama LIKE ? OR t.kop_keterangan LIKE ?)'
            const like = `%${q}%`
            params.push(like, like, like, like)
        }

        const browseQuery = { ...req.query }
        normBrowseQueryMap(browseQuery, 'jenis', JENIS_LABEL)
        normBrowseQueryMap(browseQuery, 'sumber', SUMBER_LABEL)

        const FROM_TRANSAKSI = `
            FROM tkoperasi_transaksi t
            LEFT JOIN tkoperasi_anggota a ON a.kop_nik = t.kop_nik
            LEFT JOIN tkaryawan k ON k.kar_nik = t.kop_nik`

        if (req.query.distinct && BROWSE_COLUMNS_TRANSAKSI[req.query.distinct]) {
            const target = req.query.distinct
            const scoped = applyAllColumnFilters(whereClause, params, browseQuery, BROWSE_COLUMNS_TRANSAKSI, target)
            const colExpr = BROWSE_COLUMNS_TRANSAKSI[target]
            const notEmpty = NUMERIC_COLUMNS_TRANSAKSI.has(target)
                ? `${colExpr} IS NOT NULL`
                : `${colExpr} IS NOT NULL AND ${colExpr} <> ''`
            const [drows] = await pool.query(
                `SELECT DISTINCT ${colExpr} AS value
                 ${FROM_TRANSAKSI} ${scoped.clause} AND ${notEmpty}
                 ORDER BY value
                 LIMIT 500`,
                scoped.params
            )
            let values = drows.map((r) => r.value)
            if (target === 'jenis') values = values.map((v) => JENIS_LABEL[v] || v)
            if (target === 'sumber') values = values.map((v) => SUMBER_LABEL[v] || v)
            return success(res, values)
        }

        const filtered = applyAllColumnFilters(whereClause, params, browseQuery, BROWSE_COLUMNS_TRANSAKSI)
        const orderBy = buildOrderBy(req.query, BROWSE_COLUMNS_TRANSAKSI, 'ORDER BY t.kop_tanggal DESC, t.kop_trx_id DESC')

        const [countRows] = await pool.query(
            `SELECT COUNT(*) AS total ${FROM_TRANSAKSI} ${filtered.clause}`,
            filtered.params
        )
        const total = toInt(countRows[0]?.total)

        const [rows] = await pool.query(
            `SELECT
                t.kop_trx_id AS id,
                t.kop_nik AS nik,
                COALESCE(NULLIF(a.kop_nama, ''), k.kar_nama, '') AS nama,
                DATE_FORMAT(t.kop_tanggal, '%Y-%m-%d') AS tanggal,
                t.kop_periode AS periode,
                t.kop_tahun AS tahun,
                t.kop_jenis AS jenis,
                t.kop_jumlah AS jumlah,
                t.kop_sumber AS sumber,
                COALESCE(t.kop_ref, '') AS ref,
                COALESCE(t.kop_keterangan, '') AS keterangan,
                t.kop_created_at AS dibuat
               ${FROM_TRANSAKSI}
             ${filtered.clause}
             ${orderBy}
             LIMIT ? OFFSET ?`,
            [...filtered.params, limit, offset]
        )

        const [totalRows] = await pool.query(
            `SELECT
                COALESCE(SUM(CASE WHEN t.kop_jenis IN ('SIMPANAN_POKOK','SIMPANAN_WAJIB','SIMPANAN_SUKARELA') THEN t.kop_jumlah ELSE 0 END), 0) AS simpanan,
                COALESCE(SUM(CASE WHEN t.kop_jenis = 'PENARIKAN_SIMPANAN' THEN t.kop_jumlah ELSE 0 END), 0) AS penarikan,
                COALESCE(SUM(CASE WHEN t.kop_jenis = 'PINJAMAN' THEN t.kop_jumlah ELSE 0 END), 0) AS pinjaman,
                COALESCE(SUM(CASE WHEN t.kop_jenis = 'ANGSURAN' THEN t.kop_jumlah ELSE 0 END), 0) AS angsuran,
                COALESCE(SUM(t.kop_jumlah), 0) AS total_jumlah
               ${FROM_TRANSAKSI}
             ${filtered.clause}`,
            filtered.params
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
        const tenor = Math.max(0, toInt(body.tenor))
        const cicilanReq = body.cicilan !== undefined && body.cicilan !== null ? Math.max(0, num(body.cicilan)) : 0

        if (!nik) return error(res, 'Anggota wajib dipilih', 400)
        if (!isJenisValid(jenis)) return error(res, 'Jenis transaksi tidak valid', 400)
        if (jenis !== JENIS.EXIT_CLEARANCE && jumlah <= 0) {
            return error(res, 'Jumlah harus lebih dari 0', 400)
        }

        await conn.beginTransaction()
        const [anggota] = await conn.query(
            'SELECT kop_nama, kop_saldo_simpanan, kop_saldo_hutang, kop_cicilan_bulanan, kop_status FROM tkoperasi_anggota WHERE kop_nik = ? FOR UPDATE',
            [nik]
        )
        if (anggota.length === 0) {
            await conn.rollback()
            return error(res, 'Anggota koperasi tidak ditemukan', 404)
        }
        const a = anggota[0]

        if (jenis === JENIS.EXIT_CLEARANCE) {
            if (toInt(a.kop_status, 1) === 0) {
                await conn.rollback()
                return error(res, 'Anggota koperasi sudah berstatus nonaktif', 400)
            }
            const simpanan = num(a.kop_saldo_simpanan)
            const hutang = num(a.kop_saldo_hutang)
            const cicilan = num(a.kop_cicilan_bulanan)
            const netJumlah = simpanan - hutang
            const refSnap = `CLEAR:${simpanan}:${hutang}:${cicilan}`
            const ketFinal = keterangan ||
                `Exit Clearance (Simpanan ${simpanan.toLocaleString('id-ID')} - Hutang ${hutang.toLocaleString('id-ID')})`

            await conn.query(
                `INSERT INTO tkoperasi_transaksi
                    (kop_nik, kop_tanggal, kop_periode, kop_tahun, kop_jenis,
                     kop_jumlah, kop_sumber, kop_ref, kop_keterangan)
                 VALUES (?, ?, NULL, NULL, ?, ?, 'MANUAL', ?, ?)`,
                [nik, tanggal, jenis, netJumlah, refSnap, ketFinal]
            )
            await conn.query(
                `UPDATE tkoperasi_anggota
                    SET kop_saldo_simpanan = 0,
                        kop_saldo_hutang = 0,
                        kop_cicilan_bulanan = 0,
                        kop_status = 0
                  WHERE kop_nik = ?`,
                [nik]
            )
            await conn.commit()

            return success(res, { nik, jenis, jumlah: netJumlah }, 'Exit Clearance koperasi berhasil disimpan', 201)
        }

        if (jenis === JENIS.ANGSURAN && jumlah > num(a.kop_saldo_hutang)) {
            await conn.rollback()
            return error(res, `Angsuran melebihi saldo hutang (sisa ${num(a.kop_saldo_hutang).toLocaleString('id-ID')})`, 400)
        }
        if (jenis === JENIS.PENARIKAN_SIMPANAN && jumlah > num(a.kop_saldo_simpanan)) {
            await conn.rollback()
            return error(res, `Penarikan melebihi saldo simpanan (sisa ${num(a.kop_saldo_simpanan).toLocaleString('id-ID')})`, 400)
        }

        const delta = deltaSaldo(jenis, jumlah)
        let refVal = null
        let cicilanBaru = 0
        if (jenis === JENIS.PINJAMAN) {
            cicilanBaru = cicilanReq > 0 ? cicilanReq : (tenor > 0 ? Math.round(jumlah / tenor) : 0)
            if (cicilanBaru > 0) {
                refVal = `CICIL:${num(a.kop_cicilan_bulanan)}`
            }
        }
        await conn.query(
            `INSERT INTO tkoperasi_transaksi
                (kop_nik, kop_tanggal, kop_periode, kop_tahun, kop_jenis,
                 kop_jumlah, kop_sumber, kop_ref, kop_keterangan)
             VALUES (?, ?, NULL, NULL, ?, ?, 'MANUAL', ?, ?)`,
            [nik, tanggal, jenis, jumlah, refVal, keterangan]
        )
        await applySaldoDelta(conn, nik, delta)
        if (cicilanBaru > 0) {
            await conn.query(
                'UPDATE tkoperasi_anggota SET kop_cicilan_bulanan = ? WHERE kop_nik = ?',
                [cicilanBaru, nik]
            )
        }
        await conn.commit()

        success(res, { nik, jenis, jumlah, cicilan: cicilanBaru || undefined }, 'Transaksi koperasi berhasil disimpan', 201)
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

        if (trx.kop_jenis === JENIS.EXIT_CLEARANCE) {
            const m = /^CLEAR:(-?[\d.]+):(-?[\d.]+):(-?[\d.]+)$/.exec(String(trx.kop_ref || ''))
            if (m) {
                await conn.query(
                    `UPDATE tkoperasi_anggota
                        SET kop_saldo_simpanan = ?,
                            kop_saldo_hutang = ?,
                            kop_cicilan_bulanan = ?,
                            kop_status = 1
                      WHERE kop_nik = ?`,
                    [num(m[1]), num(m[2]), num(m[3]), trx.kop_nik]
                )
            }
        } else {
            const delta = deltaSaldo(trx.kop_jenis, trx.kop_jumlah)
            if (delta) {
                await applySaldoDelta(conn, trx.kop_nik, {
                    simpanan: -delta.simpanan,
                    hutang: -delta.hutang,
                })
            }
            if (trx.kop_jenis === JENIS.PINJAMAN) {
                const mc = /^CICIL:(-?[\d.]+)$/.exec(String(trx.kop_ref || ''))
                if (mc) {
                    await conn.query(
                        'UPDATE tkoperasi_anggota SET kop_cicilan_bulanan = ? WHERE kop_nik = ?',
                        [num(mc[1]), trx.kop_nik]
                    )
                }
            }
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

const UNIT_PROSES_BULANAN = [
    { kd_unit: '8', nama: 'UD Bina Sarana Medika', ref: 'UNIT_8' },
    { kd_unit: '7', nama: 'PT Kalirejo Makmur', ref: 'UNIT_7' },
]
const DEFAULT_SIMPANAN_POKOK_BULANAN = 100000

function targetUnitsProses(unitParam) {
    const u = String(unitParam || '').trim()
    if (!u) return UNIT_PROSES_BULANAN
    const found = UNIT_PROSES_BULANAN.filter((x) => x.kd_unit === u)
    return found.length > 0 ? found : null
}

/**
 * GET /api/koperasi/proses-bulanan?periode=&tahun=&unit=&simpanan=
 * Preview proses koperasi bulanan untuk unit tanpa Proses Gaji
 * (UD Bina Sarana Medika & PT Kalirejo Makmur).
 */
export const getPreviewProsesBulanan = async (req, res, next) => {
    try {
        const periode = toInt(req.query.periode)
        const tahun = toInt(req.query.tahun)
        if (!periode || periode < 1 || periode > 12) {
            return error(res, 'Periode (bulan) tidak valid', 400)
        }
        if (!tahun || tahun < 2000 || tahun > 2100) {
            return error(res, 'Tahun tidak valid', 400)
        }

        const targets = targetUnitsProses(req.query.unit)
        if (!targets) {
            return error(res, 'Unit tidak didukung untuk proses bulanan ini', 400)
        }
        const unitCodes = targets.map((t) => t.kd_unit)
        const refs = targets.map((t) => t.ref)
        const simpananDefault =
            req.query.simpanan !== undefined && req.query.simpanan !== ''
                ? Math.max(0, num(req.query.simpanan))
                : DEFAULT_SIMPANAN_POKOK_BULANAN

        const [rows] = await pool.query(
            `SELECT a.kop_nik AS nik,
                    COALESCE(NULLIF(k.kar_nama, ''), a.kop_nama) AS nama,
                    k.kar_kd_unit AS kd_unit,
                    COALESCE(u.nm_unit, '') AS unit,
                    COALESCE(j.nm_jabat, '') AS jabatan,
                    COALESCE(a.kop_saldo_simpanan, 0) AS saldo_simpanan,
                    COALESCE(a.kop_saldo_hutang, 0) AS hutang,
                    COALESCE(a.kop_cicilan_bulanan, 0) AS cicilan
               FROM tkoperasi_anggota a
               JOIN tkaryawan k ON k.kar_nik = a.kop_nik
               LEFT JOIN tunit u ON u.kd_unit = k.kar_kd_unit
               LEFT JOIN tjabatan j ON j.kd_jabat = k.kar_kd_jabat
              WHERE a.kop_status = 1
                AND k.kar_status_aktif = 1
                AND k.kar_kd_unit IN (?)
              ORDER BY u.nm_unit, nama`,
            [unitCodes]
        )

        const [existingTrx] = await pool.query(
            `SELECT kop_nik, kop_jenis, kop_jumlah
               FROM tkoperasi_transaksi
              WHERE kop_periode = ? AND kop_tahun = ?
                AND kop_sumber = ? AND kop_ref IN (?)`,
            [periode, tahun, SUMBER.PROSES, refs]
        )

        const existingMap = new Map()
        for (const t of existingTrx) {
            const nik = normalizeNik(t.kop_nik)
            if (!existingMap.has(nik)) existingMap.set(nik, { simpanan: null, angsuran: null })
            const cur = existingMap.get(nik)
            if (t.kop_jenis === JENIS.SIMPANAN_POKOK) cur.simpanan = num(t.kop_jumlah)
            if (t.kop_jenis === JENIS.ANGSURAN) cur.angsuran = num(t.kop_jumlah)
        }

        const data = rows.map((r) => {
            const nik = normalizeNik(r.nik)
            const prev = existingMap.get(nik)
            const hutangEfektif = num(r.hutang) + (prev?.angsuran ?? 0)
            const cicilan = num(r.cicilan)
            const angsuranSaran = Math.min(Math.max(0, cicilan), Math.max(0, hutangEfektif))
            return {
                nik,
                nama: r.nama,
                kd_unit: String(r.kd_unit),
                unit: r.unit,
                jabatan: r.jabatan,
                saldo_simpanan: num(r.saldo_simpanan),
                hutang: hutangEfektif,
                cicilan,
                simpankoperasi: prev?.simpanan !== null && prev?.simpanan !== undefined ? prev.simpanan : simpananDefault,
                angsuran: prev?.angsuran !== null && prev?.angsuran !== undefined ? prev.angsuran : angsuranSaran,
            }
        })

        success(res, {
            periode,
            tahun,
            sudahProses: existingTrx.length,
            units: UNIT_PROSES_BULANAN,
            rows: data,
        })
    } catch (err) {
        next(err)
    }
}

/**
 * POST /api/koperasi/proses-bulanan
 * Body: { periode, tahun, unit?, rows?: [{ nik, simpankoperasi, angsuran }] }
 * Idempoten per (periode, tahun, unit): memproses ulang mengganti data lama.
 */
export const simpanProsesBulanan = async (req, res, next) => {
    const conn = await pool.getConnection()
    try {
        const periode = toInt(req.body?.periode)
        const tahun = toInt(req.body?.tahun)
        if (!periode || periode < 1 || periode > 12) {
            return error(res, 'Periode (bulan) tidak valid', 400)
        }
        if (!tahun || tahun < 2000 || tahun > 2100) {
            return error(res, 'Tahun tidak valid', 400)
        }

        const targets = targetUnitsProses(req.body?.unit)
        if (!targets) {
            return error(res, 'Unit tidak didukung untuk proses bulanan ini', 400)
        }
        const unitCodes = targets.map((t) => t.kd_unit)
        const targetByCode = new Map(targets.map((t) => [t.kd_unit, t]))

        await conn.beginTransaction()

        const [masterRows] = await conn.query(
            `SELECT a.kop_nik AS nik,
                    k.kar_kd_unit AS kd_unit,
                    COALESCE(a.kop_saldo_hutang, 0) AS hutang,
                    COALESCE(a.kop_cicilan_bulanan, 0) AS cicilan
               FROM tkoperasi_anggota a
               JOIN tkaryawan k ON k.kar_nik = a.kop_nik
              WHERE a.kop_status = 1
                AND k.kar_status_aktif = 1
                AND k.kar_kd_unit IN (?)`,
            [unitCodes]
        )

        const masterMap = new Map(masterRows.map((r) => [normalizeNik(r.nik), r]))
        const payloadRows = Array.isArray(req.body?.rows) ? req.body.rows : null

        const rowsByUnit = new Map(targets.map((t) => [t.kd_unit, []]))
        if (payloadRows) {
            for (const r of payloadRows) {
                const nik = normalizeNik(r?.nik)
                const master = masterMap.get(nik)
                if (!master) continue
                const kd = String(master.kd_unit)
                if (!rowsByUnit.has(kd)) continue
                rowsByUnit.get(kd).push({
                    nik,
                    simpankoperasi: Math.max(0, num(r?.simpankoperasi ?? r?.koperasi)),
                    angsuran: Math.max(0, num(r?.angsuran)),
                })
            }
        } else {
            for (const r of masterRows) {
                const kd = String(r.kd_unit)
                rowsByUnit.get(kd)?.push({
                    nik: normalizeNik(r.nik),
                    simpankoperasi: DEFAULT_SIMPANAN_POKOK_BULANAN,
                    angsuran: hitungPotonganAnggota(r),
                })
            }
        }

        let dihapus = 0
        let dicatat = 0
        let jumlahKaryawan = 0

        for (const [kd, list] of rowsByUnit.entries()) {
            const meta = targetByCode.get(kd)
            if (!meta) continue
            jumlahKaryawan += list.length
            const hasil = await syncTransaksiPeriode(conn, {
                periode,
                tahun,
                rows: list,
                ref: meta.ref,
                sumber: SUMBER.PROSES,
                label: meta.nama,
            })
            dihapus += hasil.dihapus
            dicatat += hasil.dicatat
        }

        await conn.commit()

        success(
            res,
            { periode, tahun, jumlahKaryawan, dihapus, dicatat },
            `Proses koperasi bulanan ${periode}/${tahun} selesai: ${dicatat} transaksi dicatat untuk ${jumlahKaryawan} anggota`
        )
    } catch (err) {
        try { await conn.rollback() } catch { /* abaikan */ }
        next(err)
    } finally {
        conn.release()
    }
}
