import pool from './src/config/database.js'

async function fixTrigger() {
    try {
        await pool.query('DROP TRIGGER IF EXISTS tkaryawan_before_insert')
        await pool.query(`
            CREATE TRIGGER tkaryawan_before_insert BEFORE INSERT ON tkaryawan FOR EACH ROW BEGIN
                DECLARE v_pkwt_nomor VARCHAR(50);
                DECLARE v_tgl_akhir DATE;
                DECLARE v_roman_month VARCHAR(4); 
                DECLARE v_year VARCHAR(4);
                DECLARE v_max_num INT;
                DECLARE v_prefix VARCHAR(30);

                SET v_roman_month = CASE MONTH(NEW.kar_tgl_masuk)
                    WHEN 1 THEN 'I'
                    WHEN 2 THEN 'II'
                    WHEN 3 THEN 'III'
                    WHEN 4 THEN 'IV'
                    WHEN 5 THEN 'V'
                    WHEN 6 THEN 'VI'
                    WHEN 7 THEN 'VII'
                    WHEN 8 THEN 'VIII'
                    WHEN 9 THEN 'IX'
                    WHEN 10 THEN 'X'
                    WHEN 11 THEN 'XI'
                    WHEN 12 THEN 'XII'
                END;

                SET v_year = YEAR(NEW.kar_tgl_masuk);
                SET v_prefix = CONCAT('KK.BSMGRUP-', v_roman_month, '-', v_year);

                SELECT MAX(CAST(SUBSTRING_INDEX(pkwt_nomor, '-', 1) AS UNSIGNED))
                INTO v_max_num
                FROM tpkwt
                WHERE CONVERT(pkwt_nomor USING utf8mb4) COLLATE utf8mb4_general_ci LIKE CONVERT(CONCAT('%-', v_prefix, '%') USING utf8mb4) COLLATE utf8mb4_general_ci;

                IF v_max_num IS NULL THEN
                    SET v_max_num = 0;
                END IF;

                SET v_pkwt_nomor = CONCAT(
                    LPAD(v_max_num + 1, 3, '0'),
                    '-',
                    v_prefix
                );

                SET v_tgl_akhir = DATE_ADD(
                    DATE_ADD(NEW.kar_tgl_masuk, INTERVAL 6 MONTH),
                    INTERVAL -1 DAY
                );

                INSERT INTO tpkwt (
                    pkwt_nomor,
                    pkwt_kar_nik,
                    pkwt_tanggal,
                    pkwt_kar_status1,
                    pkwt_tgl_mulai1,
                    pkwt_tgl_akhir1,
                    pkwt_kar_status2,
                    pkwt_tgl_mulai2,
                    pkwt_tgl_akhir2
                ) VALUES (
                    v_pkwt_nomor,
                    NEW.kar_nik,
                    NOW(),
                    '',
                    NULL,
                    NULL,
                    'PKWT 1',
                    NEW.kar_tgl_masuk,
                    v_tgl_akhir
                );

                SET new.DATE_create:=NOW();
            END
        `)
        console.log('✅ Trigger tkaryawan_before_insert successfully updated with explicit COLLATE!')
    } catch (err) {
        console.error('❌ Error updating trigger:', err.message)
    } finally {
        process.exit(0)
    }
}

fixTrigger()
