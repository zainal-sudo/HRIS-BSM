import mysql from 'mysql2/promise'
import dotenv from 'dotenv'
dotenv.config()

// 🔥 Connection Pool (sehat, tidak numpuk)
const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASS || '',
    database: process.env.DB_NAME || 'bsm_hris',
    waitForConnections: true,
    connectionLimit: 10,         // Max 10 koneksi concurrent
    queueLimit: 0,               // Unlimited queue
    enableKeepAlive: true,       // Jaga koneksi tetap hidup
    keepAliveInitialDelay: 0,
    connectTimeout: 10000,       // Timeout 10 detik
    // Samakan collation koneksi dengan kolom legacy (utf8mb4_general_ci).
    // MariaDB 11.4+ memakai default utf8mb4_uca1400_ai_ci untuk literal/parameter,
    // sehingga LIKE/WHERE dengan kolom lama error "Illegal mix of collations".
    charset: 'utf8mb4_general_ci',
})

// 🔥 Pastikan collation sesi sama dengan kolom legacy. Opsi `charset` di atas
// sudah meminta utf8mb4_general_ci saat handshake, tetapi MariaDB 11.4+ bisa
// tetap memakai utf8mb4_uca1400_ai_ci (character_set_collations). SET NAMES
// eksplisit di tiap koneksi baru menjamin parameter/prepared statement tidak
// lagi bentrok dengan kolom lama.
pool.on('connection', (conn) => {
    conn.query("SET NAMES utf8mb4 COLLATE utf8mb4_general_ci", (err) => {
        if (err) console.error('❌ Gagal set collation koneksi:', err.message)
    })
})

// 🔥 Test koneksi saat startup
pool.getConnection()
    .then(conn => {
        console.log('✅ Database connected successfully')
        conn.release()
    })
    .catch(err => {
        console.error('❌ Database connection failed:', err.message)
    })

export default pool