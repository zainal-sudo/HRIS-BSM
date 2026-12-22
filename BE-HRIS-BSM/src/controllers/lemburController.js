import pool from '../config/database.js'
import { success, error, paginated } from '../helpers/response.js'
import { buildOrderBy, applyAllColumnFilters, dateRangeClause } from '../helpers/browse.js'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const uploadsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'uploads')

/**
 * GET /api/lembur
 * Browse lembur dengan filter tanggal dan unit
 */

const TABEL_LEMBUR = 'tlembur'
const TABEL_TAMPUNG = 'tlemburtampung'

const nomorBerikutnya = async (db, tanggal) => {
    const d = new Date(tanggal)
    const yymm = d.getFullYear().toString().slice(2) + String(d.getMonth() + 1).padStart(2, '0')
    const prefix = `LMB.${yymm}.`

    const [rows] = await db.query(
        'SELECT MAX(lem_nomor) AS maxNomor FROM tlemburtampung WHERE lem_nomor LIKE ?',
        [`${prefix}%`]
    )

    let nextNum = 1
    if (rows[0]?.maxNomor) {
        nextNum = parseInt(rows[0].maxNomor.split('.')[2]) + 1
    }

    return `${prefix}${String(nextNum).padStart(4, '0')}`
}

const cariTabelNomor = async (nomor) => {
    const urutan = String(nomor).startsWith('LMB.') ? [TABEL_TAMPUNG, TABEL_LEMBUR] : [TABEL_LEMBUR, TABEL_TAMPUNG]

    for (const tabel of urutan) {
        const [rows] = await pool.query(`SELECT lem_nomor FROM ${tabel} WHERE lem_nomor = ?`, [nomor])
        if (rows.length > 0) return tabel
    }

    return null
}

const kolomLembur = (tabel) => tabel === TABEL_TAMPUNG ? '*, lem_status' : '*, NULL AS lem_status'

const menitDariJam = (jam) => {
    const [h, m] = String(jam || '').split(':').map(Number)
    if (!Number.isFinite(h) || !Number.isFinite(m)) return null
    return h * 60 + m
}

const hitungDurasiLembur = (jamMulai, jamAkhir) => {
    const mulai = menitDariJam(jamMulai)
    const akhir = menitDariJam(jamAkhir)
    if (mulai === null || akhir === null) return null
    const total = akhir >= mulai ? akhir - mulai : akhir + 24 * 60 - mulai
    const jam = Math.floor(total / 60)
    const menit = total % 60
    return `${String(jam).padStart(2, '0')}:${String(menit).padStart(2, '0')}`
}

const hitungPoinLembur = (jamMulai, jamAkhir) => {
    const mulai = menitDariJam(jamMulai)
    const akhir = menitDariJam(jamAkhir)
    if (mulai === null || akhir === null) return 0
    const durasiJam = (akhir >= mulai ? akhir - mulai : akhir + 24 * 60 - mulai) / 60
    if (durasiJam <= 0) return 0
    const poin = durasiJam <= 1 ? durasiJam * 1.5 : 1.5 + (durasiJam - 1) * 2
    return Math.round(poin * 10000) / 10000
}

// Whitelist sort & filter kolom pada subquery UNION (alias frontend -> alias sub).
// Jam_out adalah agregasi sehingga tidak ikut sort/filter.
const BROWSE_COLUMNS = {
    Nomor: 'sub.`Nomor`',
    NIK: 'sub.`NIK`',
    Nama: 'sub.`Nama`',
    Jabatan: 'sub.`Jabatan`',
    Departmen: 'sub.`Departmen`',
    Unit: 'sub.`Unit`',
    Tanggal: 'sub.`Tanggal`',
    JamMulai: 'sub.`JamMulai`',
    JamAkhir: 'sub.`JamAkhir`',
    Keterangan: 'sub.`Keterangan`',
    Poin: 'sub.`Poin`',
    Durasi: 'sub.`Durasi`',
    Status: 'sub.`Status`',
}
const DATE_ALIASES = new Set(['Tanggal'])
export const getAllLembur = async (req, res, next) => {
    try {
        const page = parseInt(req.query.page) || 1
        const perPage = parseInt(req.query.per_page) || 25
        const search = req.query.search || ''
        const startDate = req.query.start_date || null
        const endDate = req.query.end_date || null
        const offset = (page - 1) * perPage

        let whereClause = ''
        const params = []

        // Filter unit
        if (req.user.user.toLowerCase() !== 'pusat') {
            if (String(req.user.kd_unit).includes('%')) {
                whereClause = ' WHERE e.nm_unit LIKE ?'
                params.push(req.user.kd_unit)
            } else {
                whereClause = ' WHERE e.kd_unit = ?'
                params.push(req.user.kd_unit)
            }
        } else {
            whereClause = ' WHERE 1=1'
        }

        // Filter tanggal (aman untuk kolom DATE/DATETIME: batas < end + 1 hari)
        if (startDate && endDate) {
            const range = dateRangeClause('a.lem_tanggal', startDate, endDate)
            whereClause += range.clause
            params.push(...range.params)
        }

        // Search
        if (search) {
            whereClause += ` AND (a.lem_nomor LIKE ? OR b.kar_nik LIKE ? OR b.kar_nama LIKE ?)`
            params.push(`%${search}%`, `%${search}%`, `%${search}%`)
        }

        const selectLembur = `
      SELECT 
        a.lem_nomor AS Nomor,
        a.lem_kar_nik AS NIK,
        b.kar_nama AS Nama,
        c.nm_jabat AS Jabatan,
        d.nm_dept AS Departmen,
        e.nm_unit AS Unit,
        DATE_FORMAT(a.lem_tanggal, '%Y-%m-%d') AS Tanggal,
        a.lem_jammulai AS JamMulai,
        a.lem_jamakhir AS JamAkhir,
        a.lem_keterangan AS Keterangan,
        MAX(CASE WHEN f.status_absen IN (1,2) THEN TIME(f.tanggal) END) AS Jam_out,
        a.lem_poin AS Poin,
        a.lem_durasi AS Durasi,
        a.lem_foto AS foto,
        NULL AS Status
      FROM tlembur a
      LEFT JOIN tkaryawan b ON a.lem_kar_nik = b.kar_nik
      LEFT JOIN tjabatan c ON c.kd_jabat = b.kar_kd_jabat
      LEFT JOIN tdept d ON d.kd_dept = b.kar_kd_dept
      LEFT JOIN tunit e ON e.kd_unit = b.kar_kd_unit
      LEFT JOIN tabsensitampung f ON (f.kar_nik = a.lem_kar_nik AND COALESCE(f.tanggal_kerja, DATE(f.tanggal)) = a.lem_tanggal)
    `

        const selectTampung = `
      SELECT 
        a.lem_nomor AS Nomor,
        a.lem_kar_nik AS NIK,
        b.kar_nama AS Nama,
        c.nm_jabat AS Jabatan,
        d.nm_dept AS Departmen,
        e.nm_unit AS Unit,
        DATE_FORMAT(a.lem_tanggal, '%Y-%m-%d') AS Tanggal,
        a.lem_jammulai AS JamMulai,
        a.lem_jamakhir AS JamAkhir,
        a.lem_keterangan AS Keterangan,
        MAX(CASE WHEN f.status_absen IN (1,2) THEN TIME(f.tanggal) END) AS Jam_out,
        a.lem_poin AS Poin,
        a.lem_durasi AS Durasi,
        a.lem_foto AS foto,
        a.lem_status AS Status
      FROM tlemburtampung a
      LEFT JOIN tkaryawan b ON a.lem_kar_nik = b.kar_nik
      LEFT JOIN tjabatan c ON c.kd_jabat = b.kar_kd_jabat
      LEFT JOIN tdept d ON d.kd_dept = b.kar_kd_dept
      LEFT JOIN tunit e ON e.kd_unit = b.kar_kd_unit
      LEFT JOIN tabsensitampung f ON (f.kar_nik = a.lem_kar_nik AND COALESCE(f.tanggal_kerja, DATE(f.tanggal)) = a.lem_tanggal)
    `

        const groupBy = `
      GROUP BY a.lem_nomor, a.lem_kar_nik, b.kar_nama, c.nm_jabat, d.nm_dept, e.nm_unit, a.lem_tanggal, a.lem_jammulai, a.lem_jamakhir, a.lem_keterangan, a.lem_poin, a.lem_durasi, a.lem_foto
    `

        const baseQuery = `${selectLembur}${whereClause}${groupBy} UNION ALL ${selectTampung}${whereClause} AND COALESCE(a.lem_status, '') <> 'ACCEPT'${groupBy}`
        const baseParams = [...params, ...params]

        // Filter per kolom (?filter_Nama=teks, ?filterSet_Nama=a&filterSet_Nama=b) + sorting (?sort_by=, ?sort_dir=)
        const filtered = applyAllColumnFilters('', [], req.query, BROWSE_COLUMNS)
        const subWhere = filtered.clause ? ` WHERE 1=1 ${filtered.clause}` : ''
        const filteredParams = filtered.params
        const orderBy = buildOrderBy(req.query, BROWSE_COLUMNS, 'ORDER BY Tanggal DESC')

        // ?distinct=Nama -> daftar nilai unik untuk popup filter header
        if (req.query.distinct && BROWSE_COLUMNS[req.query.distinct]) {
            const target = req.query.distinct
            const scoped = applyAllColumnFilters('', [], req.query, BROWSE_COLUMNS, target)
            const dsel = DATE_ALIASES.has(target)
                ? `DATE_FORMAT(sub.\`${target}\`, '%Y-%m-%d')`
                : `sub.\`${target}\``
            const [drows] = await pool.query(
                `SELECT DISTINCT ${dsel} AS value FROM (${baseQuery}) sub WHERE 1=1 ${scoped.clause} AND sub.\`${target}\` IS NOT NULL AND sub.\`${target}\` <> '' ORDER BY value LIMIT 500`,
                [...baseParams, ...scoped.params]
            )
            return success(res, drows.map((r) => r.value))
        }

        // Count
        const [countResult] = await pool.query(
            `SELECT COUNT(*) as total FROM (${baseQuery}) as sub ${subWhere}`,
            [...baseParams, ...filteredParams]
        )
        const total = countResult[0].total

        // Data
        const [rows] = await pool.query(
            `SELECT * FROM (${baseQuery}) as sub ${subWhere} ${orderBy} LIMIT ? OFFSET ?`,
            [...baseParams, ...filteredParams, perPage, offset]
        )

        paginated(res, rows, {
            page,
            per_page: perPage,
            total,
            last_page: Math.ceil(total / perPage)
        })

    } catch (err) {
        next(err)
    }
}

/**
 * GET /api/lembur/max-kode
 * Generate nomor lembur otomatis: LEM.yymm.xxxx
 */
export const getMaxKode = async (req, res, next) => {
    try {
        const tanggal = req.query.tanggal || new Date().toISOString().split('T')[0]
        const kode = await nomorBerikutnya(pool, tanggal)

        success(res, { kode })

    } catch (err) {
        next(err)
    }
}

/**
 * GET /api/lembur/:id
 * Get single lembur by lem_nomor
 */
export const getLemburById = async (req, res, next) => {
    try {
        const tabel = await cariTabelNomor(req.params.id)

        if (!tabel) {
            return error(res, 'Data lembur tidak ditemukan', 404)
        }

        const [rows] = await pool.query(
            `SELECT ${kolomLembur(tabel)} FROM ${tabel} WHERE lem_nomor = ?`,
            [req.params.id]
        )

        if (rows.length === 0) {
            return error(res, 'Data lembur tidak ditemukan', 404)
        }

        success(res, rows[0])

    } catch (err) {
        next(err)
    }
}

/**
 * GET /api/lembur/karyawan/:nik
 * Detail karyawan + absensi
 */
export const getDetailKaryawan = async (req, res, next) => {
    try {
        const nik = req.params.nik
        const tanggal = req.query.tanggal || new Date().toISOString().split('T')[0]

        // Detail karyawan
        const query = `
      SELECT a.kar_nama, b.nm_dept, c.nm_jabat
      FROM tkaryawan a
      LEFT JOIN tdept b ON a.kar_kd_dept = b.kd_dept
      LEFT JOIN tjabatan c ON a.kar_kd_jabat = c.kd_jabat
      WHERE a.kar_nik = ?
    `
        const [rows] = await pool.query(query, [nik])

        if (rows.length === 0) {
            return error(res, 'Karyawan tidak ditemukan', 404)
        }

        // Ambil absensi untuk tanggal tersebut
        const absenQuery = `
      SELECT 
        MIN(CASE WHEN status_absen = 1 THEN TIME(tanggal) END) AS Jam_in,
        MAX(CASE WHEN status_absen IN (1,2) THEN TIME(tanggal) END) AS Jam_out
      FROM tabsensitampung
      WHERE kar_nik = ? AND DATE(tanggal) = ?
    `
        const [absenRows] = await pool.query(absenQuery, [nik, tanggal])

        success(res, {
            ...rows[0],
            absensi: absenRows[0] || { Jam_in: null, Jam_out: null }
        })

    } catch (err) {
        next(err)
    }
}

/**
 * POST /api/lembur
 * Create new lembur
 */
export const createLembur = async (req, res, next) => {
    try {
        const { lem_nomor, lem_kar_nik, lem_tanggal, lem_jammulai, lem_jamakhir, lem_keterangan, lem_foto } = req.body

        if (!lem_kar_nik || !lem_tanggal || !lem_jammulai || !lem_jamakhir) {
            return error(res, 'NIK, tanggal, jam mulai, dan jam akhir wajib diisi', 400)
        }

        const nomor = lem_nomor && String(lem_nomor).startsWith('LMB.')
            ? lem_nomor
            : await nomorBerikutnya(pool, lem_tanggal)

        await pool.query(
            'INSERT INTO tlemburtampung (lem_nomor, lem_kar_nik, lem_tanggal, lem_jammulai, lem_jamakhir, lem_keterangan, lem_foto, lem_poin, lem_durasi, lem_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [nomor, lem_kar_nik, lem_tanggal, lem_jammulai, lem_jamakhir, lem_keterangan, lem_foto || null, hitungPoinLembur(lem_jammulai, lem_jamakhir), hitungDurasiLembur(lem_jammulai, lem_jamakhir), 'PENDING']
        )

        const [rows] = await pool.query(
            `SELECT ${kolomLembur(TABEL_TAMPUNG)} FROM tlemburtampung WHERE lem_nomor = ?`,
            [nomor]
        )
        success(res, rows[0], 'Data lembur masuk antrian persetujuan', 201)

    } catch (err) {
        next(err)
    }
}

/**
 * PUT /api/lembur/:id
 * Update lembur
 */
export const updateLembur = async (req, res, next) => {
    try {
        const { lem_kar_nik, lem_tanggal, lem_jammulai, lem_jamakhir, lem_keterangan, lem_foto } = req.body

        const tabel = await cariTabelNomor(req.params.id)

        if (!tabel) {
            return error(res, 'Data lembur tidak ditemukan', 404)
        }

        await pool.query(
            `UPDATE ${tabel} SET lem_kar_nik=?, lem_tanggal=?, lem_jammulai=?, lem_jamakhir=?, lem_keterangan=?, lem_foto=?, lem_poin=?, lem_durasi=? WHERE lem_nomor=?`,
            [lem_kar_nik, lem_tanggal, lem_jammulai, lem_jamakhir, lem_keterangan, lem_foto || null, hitungPoinLembur(lem_jammulai, lem_jamakhir), hitungDurasiLembur(lem_jammulai, lem_jamakhir), req.params.id]
        )

        const [rows] = await pool.query(
            `SELECT ${kolomLembur(tabel)} FROM ${tabel} WHERE lem_nomor = ?`,
            [req.params.id]
        )
        success(res, rows[0], 'Data lembur berhasil diupdate')

    } catch (err) {
        next(err)
    }
}

/**
 * DELETE /api/lembur/:id
 * Delete lembur
 */
export const deleteLembur = async (req, res, next) => {
    try {
        const tabel = await cariTabelNomor(req.params.id)

        if (!tabel) {
            return error(res, 'Data lembur tidak ditemukan', 404)
        }

        if (tabel === TABEL_LEMBUR) {
            await pool.query('DELETE FROM tlemburtampung WHERE lem_nomor_tujuan = ?', [req.params.id])
        }

        await pool.query(`DELETE FROM ${tabel} WHERE lem_nomor = ?`, [req.params.id])
        success(res, null, 'Data lembur berhasil dihapus')

    } catch (err) {
        next(err)
    }
}

/**
 * POST /api/lembur/upload
 * Upload bukti lembur disimpan lokal di backend (server bukti legacy sudah mati).
 */
export const uploadFoto = async (req, res, next) => {
    try {
        if (!req.file) {
            return res.status(400).json({ status: 'error', message: 'File tidak ditemukan' })
        }

        const prefix = String(req.body.prefix || 'LM').replace(/[^A-Za-z0-9_-]/g, '') || 'LM'
        const ext = path.extname(req.file.originalname || '').toLowerCase().slice(0, 10)
        const filename = `${prefix}${Date.now()}${ext}`

        await fs.promises.mkdir(uploadsDir, { recursive: true })
        await fs.promises.writeFile(path.join(uploadsDir, filename), req.file.buffer)

        res.json({ status: 'success', filename: `/api/uploads/${filename}` })
    } catch (err) {
        console.error('❌ Upload lembur error:', err)
        res.status(500).json({ status: 'error', message: 'Gagal upload file' })
    }
}

/**
 * POST /api/lembur/batch
 * Insert batch lembur
 */
export const createLemburBatch = async (req, res, next) => {
    const conn = await pool.getConnection()
    try {
        const { lem_tanggal, lem_keterangan, lem_foto, rows } = req.body

        if (!lem_tanggal || !rows || rows.length === 0) {
            return error(res, 'Tanggal dan minimal 1 karyawan wajib diisi', 400)
        }

        await conn.beginTransaction()

        const results = []
        for (const row of rows) {
            const lem_nomor = await nomorBerikutnya(conn, lem_tanggal)

            await conn.query(
                'INSERT INTO tlemburtampung (lem_nomor, lem_kar_nik, lem_tanggal, lem_jammulai, lem_jamakhir, lem_keterangan, lem_foto, lem_poin, lem_durasi, lem_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [lem_nomor, row.nik, lem_tanggal, row.jamMulai, row.jamAkhir, row.keterangan || lem_keterangan, lem_foto || null, hitungPoinLembur(row.jamMulai, row.jamAkhir), hitungDurasiLembur(row.jamMulai, row.jamAkhir), 'PENDING']
            )

            results.push({ lem_nomor, nik: row.nik })
        }

        await conn.commit()
        success(res, results, `Berhasil menyimpan ${rows.length} data lembur, menunggu persetujuan`, 201)

    } catch (err) {
        await conn.rollback()
        next(err)
    } finally {
        conn.release()
    }
}