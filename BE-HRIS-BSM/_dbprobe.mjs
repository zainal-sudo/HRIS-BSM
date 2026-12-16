import mysql from 'mysql2/promise'
const shots = [
  ['VPS 103.103.22.7:3306', '103.103.22.7', 3306, 'root', 'BsmCabang321??'],
  ['BSM 192.168.194.33:3306', '192.168.194.33', 3306, 'root', 'BsmCabang321?'],
]
for (const [label, host, port, user, password] of shots) {
  const t0 = Date.now()
  try {
    const c = await mysql.createConnection({ host, port, user, password, database: host === '103.103.22.7' ? 'hrd' : 'hrd', connectTimeout: 60000 })
    const [r] = await c.query("SELECT @@hostname h, @@version v, @@collation_connection cc, DATABASE() db")
    console.log(label, 'OK in', Date.now()-t0, 'ms', JSON.stringify(r[0]))
    await c.end()
  } catch (e) {
    console.log(label, 'ERR in', Date.now()-t0, 'ms', e.code, e.message)
  }
}
