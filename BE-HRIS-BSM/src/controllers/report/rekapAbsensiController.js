import pool from '../../config/database.js'
import { success, error } from '../../helpers/response.js'

export const getRekapAbsensi = async (req, res, next) => {
    try {
        // Ambil query parameter
        const startDate = req.query.start_date || null
        const endDate = req.query.end_date || null
        const additionalFilters = req.query.filters || null

        // Parse filters jika ada (JSON string)
        let filters = {}
        if (additionalFilters) {
            try {
                filters = JSON.parse(additionalFilters)
            } catch (e) {
                // ignore
            }
        }

        if (!startDate || !endDate) {
            return error(res, 'Tanggal start dan end wajib diisi', 400)
        }

        // Filter unit (pusat / unit)
        let unitFilter = '%'
        let unitRotiSet = null
        if (req.user.user.toLowerCase() !== 'pusat') {
            unitFilter = req.user.kd_unit
            if (String(unitFilter).includes('%')) {
                const [unitRows] = await pool.query("SELECT kd_unit FROM tunit WHERE nm_unit LIKE ?", [unitFilter])
                unitRotiSet = new Set(unitRows.map(r => String(r.kd_unit)))
                unitFilter = '%' // Tarik semua lalu filter di JS jika unitRotiSet ada
            }
        }

        // Query untuk rekap absensi (panggil stored procedure)
        let query = 'CALL rekap_absensiv3(?, ?, ?)'
        const params = [startDate, endDate, unitFilter]

        // Eksekusi query
        const [rows] = await pool.query(query, params)

        // Hasil stored procedure ada di rows[0]
        let data = rows[0] || []

        if (unitRotiSet) {
            // Filter berdasarkan NIK atau unit karyawan yang ada di unitRotiSet
            const [empRows] = await pool.query("SELECT kar_nik FROM tkaryawan WHERE kar_kd_unit IN (?)", [Array.from(unitRotiSet)])
            const nikSet = new Set(empRows.map(e => String(e.kar_nik)))
            data = data.filter(r => nikSet.has(String(r.Nik)))
        }

        // Return response
        success(res, data)

    } catch (err) {
        next(err)
    }
} 