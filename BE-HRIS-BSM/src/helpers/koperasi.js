/**
 * Aturan & konstanta modul Koperasi Karyawan.
 *
 * Sumber data awal: D:\koperasi 1 nov.xlsx
 *   kolom: Nama | Saldo simpanan pokok | Saldo Hutang | Default Cicilan | NIK
 *
 * Saldo berjalan disimpan di tkoperasi_anggota, sedangkan setiap perubahan
 * dicatat sebagai baris di tkoperasi_transaksi (buku besar). Nilai saldo
 * diubah relatif terhadap transaksi supaya simpan-ulang Proses Gaji pada
 * periode yang sama tidak menggandakan potongan.
 */

/** Ubah apa pun jadi angka, nilai kosong/rusak -> 0 */
export const num = (v) => {
    const n = Number(v)
    return isNaN(n) ? 0 : n
}

/** Normalisasi NIK (Excel kadang membacanya sebagai angka). */
export const normalizeNik = (v) => {
    if (v === null || v === undefined) return ''
    if (typeof v === 'number' && isFinite(v)) return String(Math.trunc(v))
    return String(v).trim().replace(/\.0+$/, '')
}

/** Daftar jenis transaksi yang didukung. */
export const JENIS = {
    SIMPANAN_POKOK: 'SIMPANAN_POKOK',
    SIMPANAN_WAJIB: 'SIMPANAN_WAJIB',
    SIMPANAN_SUKARELA: 'SIMPANAN_SUKARELA',
    PENARIKAN_SIMPANAN: 'PENARIKAN_SIMPANAN',
    PINJAMAN: 'PINJAMAN',
    ANGSURAN: 'ANGSURAN',
    EXIT_CLEARANCE: 'EXIT_CLEARANCE',
}

/** Label tampilan untuk UI & laporan. */
export const JENIS_LABEL = {
    [JENIS.SIMPANAN_POKOK]: 'Simpanan Pokok',
    [JENIS.SIMPANAN_WAJIB]: 'Simpanan Wajib',
    [JENIS.SIMPANAN_SUKARELA]: 'Simpanan Sukarela',
    [JENIS.PENARIKAN_SIMPANAN]: 'Penarikan Simpanan',
    [JENIS.PINJAMAN]: 'Pinjaman',
    [JENIS.ANGSURAN]: 'Angsuran',
    [JENIS.EXIT_CLEARANCE]: 'Exit Clearance',
}

export const JENIS_LIST = Object.values(JENIS)

/** Sumber pencatatan transaksi. */
export const SUMBER = {
    IMPORT: 'IMPORT',
    MANUAL: 'MANUAL',
    GAJI: 'GAJI',
    PROSES: 'PROSES',
}

export const SUMBER_LABEL = {
    [SUMBER.IMPORT]: 'Import',
    [SUMBER.MANUAL]: 'Manual',
    [SUMBER.GAJI]: 'Potong Gaji',
    [SUMBER.PROSES]: 'Proses Bulanan',
}

export const isJenisValid = (jenis) => JENIS_LIST.includes(String(jenis || ''))

/**
 * Efek satu transaksi terhadap saldo anggota.
 *   + simpanan => saldo simpanan bertambah
 *   - simpanan => saldo simpanan berkurang
 *   + hutang   => saldo hutang bertambah (pinjaman baru)
 *   - hutang   => saldo hutang berkurang (angsuran)
 */
export function deltaSaldo(jenis, jumlah) {
    const j = num(jumlah)
    switch (jenis) {
        case JENIS.SIMPANAN_POKOK:
        case JENIS.SIMPANAN_WAJIB:
        case JENIS.SIMPANAN_SUKARELA:
            return { simpanan: j, hutang: 0 }
        case JENIS.PENARIKAN_SIMPANAN:
            return { simpanan: -j, hutang: 0 }
        case JENIS.PINJAMAN:
            return { simpanan: 0, hutang: j }
        case JENIS.ANGSURAN:
            return { simpanan: 0, hutang: -j }
        default:
            return null
    }
}

/** Terapkan perubahan saldo ke master anggota (relatif). */
export async function applySaldoDelta(conn, nik, delta) {
    if (!nik || !delta) return
    const dSimpanan = num(delta.simpanan)
    const dHutang = num(delta.hutang)
    if (dSimpanan === 0 && dHutang === 0) return
    await conn.query(
        `UPDATE tkoperasi_anggota
            SET kop_saldo_simpanan = kop_saldo_simpanan + ?,
                kop_saldo_hutang   = kop_saldo_hutang + ?
          WHERE kop_nik = ?`,
        [dSimpanan, dHutang, nik]
    )
}

/** Nominal potongan yang disarankan: cicilan bulanan dibatasi sisa hutang. */
export function hitungPotonganAnggota(row) {
    const cicilan = Math.max(0, num(row?.cicilan ?? row?.kop_cicilan_bulanan))
    const hutang = Math.max(0, num(row?.hutang ?? row?.kop_saldo_hutang))
    return Math.min(cicilan, hutang)
}

/**
 * Ambil data koperasi untuk sekumpulan NIK dari database utama.
 * Dipakai modul Proses Gaji (PKRT/N3/BSM) supaya kolom angsuran otomatis
 * terisi cicilan bulanan bila sisa hutang anggota masih ada.
 *
 * @param {object} db   pool/connection database utama
 * @param {Array}  niks daftar NIK
 * @returns {Map<string, {simpanan:number, hutang:number, cicilan:number, potongan:number}>}
 */
export async function getKoperasiByNik(db, niks = []) {
    const map = new Map()
    const list = [...new Set(niks.map(normalizeNik).filter(Boolean))]
    const CHUNK = 500

    for (let i = 0; i < list.length; i += CHUNK) {
        const slice = list.slice(i, i + CHUNK)
        const [rows] = await db.query(
            `SELECT kop_nik, kop_saldo_simpanan, kop_saldo_hutang, kop_cicilan_bulanan
               FROM tkoperasi_anggota
              WHERE kop_status = 1 AND kop_nik IN (?)`,
            [slice]
        )
        for (const r of rows) {
            const data = {
                simpanan: num(r.kop_saldo_simpanan),
                hutang: num(r.kop_saldo_hutang),
                cicilan: num(r.kop_cicilan_bulanan),
            }
            data.potongan = hitungPotonganAnggota(data)
            map.set(normalizeNik(r.kop_nik), data)
        }
    }

    return map
}


/** Tanggal terakhir pada bulan/periode tertentu (format YYYY-MM-DD). */
export function akhirPeriode(periode, tahun) {
    const p = parseInt(periode)
    const t = parseInt(tahun)
    if (!p || !t) return null
    const d = new Date(t, p, 0)
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    return `${d.getFullYear()}-${mm}-${dd}`
}

/**
 * Sinkronkan transaksi koperasi periodik (potongan gaji maupun proses
 * bulanan unit non-gaji) ke buku besar koperasi:
 *   - angsuran                    -> mengurangi saldo hutang anggota
 *   - koperasi / simpankoperasi   -> menambah saldo simpanan pokok anggota
 *
 * Idempoten per (periode, tahun, sumber, ref): transaksi lama dengan
 * penanda yang sama pada periode tersebut dibalik lalu dihapus sebelum
 * menulis ulang.
 *
 * @param {object} conn      koneksi mysql2 (dalam transaksi)
 * @param {object} opts
 * @param {number} opts.periode
 * @param {number} opts.tahun
 * @param {Array}  opts.rows   [{ nik, angsuran, koperasi/simpankoperasi }]
 * @param {string} opts.ref    penanda modul/unit, mis. 'PKRT' atau 'UNIT_7'
 * @param {string} [opts.sumber] 'GAJI' (default) atau 'PROSES'
 * @param {string} [opts.label]  label untuk keterangan transaksi
 * @returns {{dihapus:number, dicatat:number}}
 */
export async function syncTransaksiPeriode(
    conn,
    { periode, tahun, rows = [], ref = 'PKRT', sumber = SUMBER.GAJI, label = '' }
) {
    const p = parseInt(periode)
    const t = parseInt(tahun)
    if (!p || !t) return { dihapus: 0, dicatat: 0 }

    const ketTag = label || (sumber === SUMBER.PROSES ? `proses bulanan ${ref}` : `gaji ${ref}`)

    const [lama] = await conn.query(
        `SELECT kop_trx_id, kop_nik, kop_jenis, kop_jumlah
           FROM tkoperasi_transaksi
          WHERE kop_periode = ? AND kop_tahun = ?
            AND kop_sumber = ? AND kop_ref = ?
          FOR UPDATE`,
        [p, t, sumber, ref]
    )

    for (const trx of lama) {
        const delta = deltaSaldo(trx.kop_jenis, trx.kop_jumlah)
        if (delta) {
            await applySaldoDelta(conn, trx.kop_nik, {
                simpanan: -delta.simpanan,
                hutang: -delta.hutang,
            })
        }
    }

    if (lama.length > 0) {
        const ids = lama.map((r) => r.kop_trx_id)
        await conn.query(
            `DELETE FROM tkoperasi_transaksi WHERE kop_trx_id IN (?)`,
            [ids]
        )
    }

    const tanggal = akhirPeriode(p, t)
    let dicatat = 0

    for (const r of rows) {
        const nik = normalizeNik(r?.nik)
        if (!nik) continue

        const [anggota] = await conn.query(
            `SELECT kop_saldo_hutang FROM tkoperasi_anggota
              WHERE kop_nik = ? FOR UPDATE`,
            [nik]
        )
        if (anggota.length === 0) continue

        // Angsuran: cicilan bulanan, dibatasi sisa hutang.
        const angsuran = num(r?.angsuran)
        const saldoHutang = Math.max(0, num(anggota[0].kop_saldo_hutang))
        const jumlahAngsuran = Math.min(angsuran, saldoHutang)
        if (jumlahAngsuran > 0) {
            await conn.query(
                `INSERT INTO tkoperasi_transaksi
                    (kop_nik, kop_tanggal, kop_periode, kop_tahun, kop_jenis,
                     kop_jumlah, kop_sumber, kop_ref, kop_keterangan)
                 VALUES (?, ?, ?, ?, 'ANGSURAN', ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                    kop_jumlah = VALUES(kop_jumlah),
                    kop_tanggal = VALUES(kop_tanggal),
                    kop_ref = VALUES(kop_ref),
                    kop_keterangan = VALUES(kop_keterangan)`,
                [nik, tanggal, p, t, jumlahAngsuran, sumber, ref, `Potongan angsuran ${ketTag} ${p}/${t}`]
            )
            await applySaldoDelta(conn, nik, { simpanan: 0, hutang: -jumlahAngsuran })
            dicatat += 1
        }

        // Penambahan simpanan pokok anggota.
        const simpananPokok = num(r?.koperasi ?? r?.simpankoperasi)
        if (simpananPokok > 0) {
            await conn.query(
                `INSERT INTO tkoperasi_transaksi
                    (kop_nik, kop_tanggal, kop_periode, kop_tahun, kop_jenis,
                     kop_jumlah, kop_sumber, kop_ref, kop_keterangan)
                 VALUES (?, ?, ?, ?, 'SIMPANAN_POKOK', ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                    kop_jumlah = VALUES(kop_jumlah),
                    kop_tanggal = VALUES(kop_tanggal),
                    kop_ref = VALUES(kop_ref),
                    kop_keterangan = VALUES(kop_keterangan)`,
                [nik, tanggal, p, t, simpananPokok, sumber, ref, `Simpanan pokok ${ketTag} ${p}/${t}`]
            )
            await applySaldoDelta(conn, nik, { simpanan: simpananPokok, hutang: 0 })
            dicatat += 1
        }
    }

    return { dihapus: lama.length, dicatat }
}

/**
 * Sinkronkan potongan gaji ke buku besar koperasi.
 */
export async function syncPotonganGaji(conn, { periode, tahun, rows = [], ref = 'PKRT' }) {
    return syncTransaksiPeriode(conn, {
        periode,
        tahun,
        rows,
        ref,
        sumber: SUMBER.GAJI,
        label: `gaji ${ref}`,
    })
}
