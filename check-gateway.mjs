// ตรวจระบบผ่าน Gateway (Traefik Ingress) — เช็กลิสต์คนที่ 3 ข้อ "ทดสอบเปิดเว็บผ่าน Gateway"
// ใช้:  node check-gateway.mjs                      (ค่าเริ่มต้น http://192.168.56.201)
//       node check-gateway.mjs http://192.168.56.202
//       BASE=http://localhost:8080 node check-gateway.mjs   (หรือกำหนดผ่านตัวแปร BASE)
// ต้องใช้ Node.js 18 ขึ้นไป ไม่ต้องติดตั้งแพ็กเกจเพิ่ม
// สคริปต์นี้ "อ่าน" ข้อมูลอย่างเดียว ยกเว้นข้อทดสอบที่นั่งเต็ม ซึ่งจะส่งคำขอลงทะเบียนเฉพาะเมื่อวิชานั้นเต็มแล้ว (ฐานข้อมูลไม่เปลี่ยน)

import { hostname } from 'node:os'

const BASE = (process.argv[2] || process.env.BASE || 'http://192.168.56.201').replace(/\/+$/, '')
const GRADE_POINTS = { A: 4, 'B+': 3.5, B: 3, 'C+': 2.5, C: 2, 'D+': 1.5, D: 1, F: 0 } // เกณฑ์กลาง
const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']
const STUDENTS = ['6401001', '6401002', '6401003', '6401004', '6401005', '6401006', '6401007', '6401008']

const results = []
const record = (status, name, detail = '') => {
  results.push({ status, name })
  const icon = { PASS: '✅ ผ่าน ', FAIL: '❌ ไม่ผ่าน', SKIP: '⏭️  ข้าม ' }[status]
  console.log(`${icon}  ${name}${detail ? `\n           ${detail}` : ''}`)
}

async function get(path, init) {
  const res = await fetch(BASE + path, { ...init, signal: AbortSignal.timeout(10000) })
  const type = res.headers.get('content-type') || ''
  const body = type.includes('json') ? await res.json().catch(() => null) : await res.text()
  return { status: res.status, type, body }
}

async function check(name, fn) {
  try {
    const r = await fn()
    if (r === 'SKIP' || r?.skip) record('SKIP', name, r?.skip || '')
    else record('PASS', name, typeof r === 'string' ? r : '')
  } catch (e) {
    record('FAIL', name, e.message)
  }
}

const expect = (cond, msg) => {
  if (!cond) throw new Error(msg)
}

const now = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Bangkok' })
console.log(`ตรวจระบบผ่าน Gateway: ${BASE}`)
console.log(`เวลา: ${now} (Asia/Bangkok) · เครื่อง: ${hostname()} · Node ${process.version}\n`)

// เช็กว่าต่อถึงเครื่องได้ก่อน ถ้าไม่ได้ ไม่ต้องรันข้ออื่น
try {
  await fetch(BASE + '/', { signal: AbortSignal.timeout(10000) })
} catch (e) {
  console.log(`❌ ต่อไม่ถึง ${BASE} (${e.cause?.code || e.cause?.errors?.[0]?.code || e.cause?.message || e.message})`)
  console.log('   - cluster ขึ้นแล้วหรือยัง: kubectl -n sis get pods,ingress')
  console.log('   - รันจากเครื่องที่มี VM ของ cluster หรือเปล่า (IP 192.168.56.x เข้าได้เฉพาะเครื่องนั้น)')
  process.exit(1)
}

// ---------- หน้าเว็บ (Ingress "/" → frontend) ----------
let indexHtml = ''
await check('1. เปิดหน้าเว็บ / ได้', async () => {
  const r = await get('/')
  expect(r.status === 200, `ได้สถานะ ${r.status} แทน 200`)
  expect(r.type.includes('html') && r.body.includes('id="root"'), 'ไม่ใช่หน้าเว็บ React ของเรา')
  indexHtml = r.body
})

await check('2. กด F5 ที่ /schedule แล้วไม่ 404 (SPA fallback)', async () => {
  const r = await get('/schedule')
  expect(r.status === 200, `ได้สถานะ ${r.status} — nginx ต้องมี try_files $uri /index.html`)
  expect(r.type.includes('html') && r.body.includes('id="root"'), 'ไม่ได้หน้า index.html กลับมา')
})

await check('3. ไฟล์ JavaScript ของหน้าเว็บโหลดได้', async () => {
  const src = indexHtml.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
  expect(src, 'หา <script src="/assets/..."> ใน index.html ไม่เจอ')
  const r = await get(src)
  expect(r.status === 200, `${src} ได้สถานะ ${r.status}`)
  return src
})

// ---------- API (Ingress "/api" → backend) ----------
await check('4. /api ถูกส่งไปที่ Backend (ข่าวประกาศ)', async () => {
  const r = await get('/api/announcements')
  expect(r.status === 200, `ได้สถานะ ${r.status}`)
  expect(r.type.includes('json'), `ได้ ${r.type || 'ไม่มี content-type'} แทน JSON — /api อาจถูกส่งไปที่ frontend`)
  expect(Array.isArray(r.body?.items) && r.body.items.length > 0, 'ไม่มีข่าวในฐานข้อมูล')
  return `${r.body.items.length} ข่าว`
})

await check('5. ส่ง student_id ไม่ครบ ได้ 400 พร้อมข้อความ error', async () => {
  const r = await get('/api/grades')
  expect(r.status === 400, `ได้สถานะ ${r.status} แทน 400`)
  expect(typeof r.body?.error === 'string', 'ไม่มีฟิลด์ error ตามข้อกำหนดกลาง')
})

await check('6. GPAX ของ 6401001 = 3.75 (6 หน่วยกิต)', async () => {
  const r = await get('/api/gpa?student_id=6401001')
  expect(r.status === 200, `ได้สถานะ ${r.status}`)
  expect(r.body.gpa === 3.75 && r.body.total_credit === 6, `ได้ gpa ${r.body.gpa}, total_credit ${r.body.total_credit}`)
})

await check('7. GPA จาก Backend ตรงกับเกณฑ์กลาง ทุกรหัส 6401001–6401008', async () => {
  const rows = []
  for (const sid of STUDENTS) {
    const [g, p] = await Promise.all([get(`/api/grades?student_id=${sid}`), get(`/api/gpa?student_id=${sid}`)])
    expect(g.status === 200 && p.status === 200, `${sid}: ได้สถานะ ${g.status}/${p.status}`)
    const credit = g.body.items.reduce((s, x) => s + x.credit, 0)
    const points = g.body.items.reduce((s, x) => s + x.credit * GRADE_POINTS[x.grade], 0)
    const mine = credit ? Math.round((points / credit) * 100) / 100 : 0
    expect(mine === p.body.gpa && credit === p.body.total_credit,
      `${sid}: คำนวณตามเกณฑ์ได้ ${mine} (${credit} นก.) แต่ /api/gpa ตอบ ${p.body.gpa} (${p.body.total_credit} นก.)`)
    if (credit) rows.push(`${sid}=${mine.toFixed(2)}`)
  }
  return rows.join('  ')
})

await check('8. ตารางเรียน/สอบ 6401001: วันเป็น MON–SUN และวันสอบเป็น YYYY-MM-DD', async () => {
  const r = await get('/api/schedule?student_id=6401001')
  expect(r.status === 200, `ได้สถานะ ${r.status}`)
  const items = r.body.items || []
  expect(items.length > 0, `ไม่มีวิชาในเทอม ${r.body.semester} — เช็ก SEMESTER ของ Backend กับข้อมูลใน seed`)
  const badDay = items.find((x) => !DAYS.includes(x.day))
  expect(!badDay, `day = "${badDay?.day}" ไม่ใช่ MON–SUN`)
  const badDate = items.find((x) => x.exam_date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(x.exam_date))
  expect(!badDate, `exam_date = "${badDate?.exam_date}" ไม่ใช่รูปแบบ YYYY-MM-DD (วันอาจเลื่อน)`)
  return `เทอม ${r.body.semester}: ${new Set(items.map((x) => x.course_code)).size} วิชา ${items.length} คาบ`
})

let ph101
await check('9. รายวิชาและที่นั่ง (/api/courses)', async () => {
  const r = await get('/api/courses')
  expect(r.status === 200 && Array.isArray(r.body?.items), `ได้สถานะ ${r.status}`)
  ph101 = r.body.items.find((x) => x.course_code === 'PH101')
  const full = r.body.items.filter((x) => x.enrolled >= x.seats).map((x) => x.course_code)
  return `${r.body.items.length} วิชา · เต็ม: ${full.join(', ') || 'ไม่มี'}`
})

await check('10. ลงทะเบียนวิชาที่เต็ม ได้ 409 "ที่นั่งเต็ม" และข้อมูลไม่เปลี่ยน', async () => {
  if (!ph101) return { skip: 'ไม่มีวิชา PH101 ในฐานข้อมูล' }
  if (ph101.enrolled < ph101.seats) return { skip: `PH101 ยังไม่เต็ม (${ph101.enrolled}/${ph101.seats}) — ไม่ส่งคำขอ เพื่อไม่ให้ข้อมูลเปลี่ยน` }
  const r = await get('/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ student_id: '6401003', course_code: 'PH101' }),
  })
  expect(r.status === 409, `ได้สถานะ ${r.status} แทน 409`)
  const after = (await get('/api/courses')).body.items.find((x) => x.course_code === 'PH101')
  expect(after.enrolled === ph101.enrolled, `จำนวนคนลง PH101 เปลี่ยนจาก ${ph101.enrolled} เป็น ${after.enrolled}`)
  return `ข้อความ: ${r.body?.error}`
})

const count = (s) => results.filter((r) => r.status === s).length
console.log(`\nสรุป: ผ่าน ${count('PASS')} · ไม่ผ่าน ${count('FAIL')} · ข้าม ${count('SKIP')} จากทั้งหมด ${results.length} ข้อ`)
process.exit(count('FAIL') ? 1 : 0)
