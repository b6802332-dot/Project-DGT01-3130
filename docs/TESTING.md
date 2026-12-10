# ผลการทดสอบ

ผู้ทดสอบ cluster: คนที่ 2 (ทดสอบบน cluster จริง วันที่ 18 พ.ย. 2026)

## 1. ข้อมูลไม่หายเมื่อ Pod ฐานข้อมูลถูกลบ (Persistence)
```bash
kubectl get deploy,pvc -n sis
curl "http://192.168.56.201/api/register?student_id=6401003"     # ก่อน
kubectl delete pod -l app=postgres -n sis
kubectl get pods -n sis -w                                     # รอ Running
curl "http://192.168.56.201/api/register?student_id=6401003"     # หลัง ต้องข้อมูลเดิม
```
- **สถานะ Deployment และ PVC**:
```text
NAME                       READY   UP-TO-DATE   AVAILABLE   AGE
deployment.apps/backend    2/2     2            2           8d
deployment.apps/frontend   2/2     2            2           8d
deployment.apps/postgres   1/1     1            1           7d2h

NAME                                 STATUS   VOLUME                                     CAPACITY   ACCESS MODES   STORAGECLASS   AGE
persistentvolumeclaim/postgres-pvc   Bound    pvc-32996a47-3b8a-42fd-ac23-cf2b5a434b34   1Gi        RWO            local-path     7d2h
```
- **ขั้นตอนที่ทำจริง**: เรียก `POST /api/register` (`student_id: 6401003`, `course_code: CS201`) ได้ `201 Created` จากนั้นลบ Pod `postgres` รอ Pod ใหม่ขึ้น แล้วเรียก `GET` ซ้ำยังเห็น `CS201`
- **ผล**: ผ่าน ข้อมูลถูกจัดเก็บบน `postgres-pvc` (สถานะ `Bound`, `1Gi`, `local-path`)

## 2. DB ล่ม: backend ไม่ Ready แต่ไม่ restart (`/readyz` vs `/healthz`)
```bash
kubectl scale deploy/postgres --replicas=0 -n sis
sleep 20; kubectl get pods -n sis -l app=backend
kubectl scale deploy/postgres --replicas=1 -n sis
```
- **ผลหลัง scale เป็น 0 (รอ 20 วินาที)**:
```text
NAME                       READY   STATUS    RESTARTS   AGE
backend-7cb5c5c4b5-4bqhr   0/1     Running   0          23m
backend-7cb5c5c4b5-7psd6   0/1     Running   0          23m
```
- **ผลหลัง scale กลับเป็น 1**: `postgres` rollout สำเร็จ `backend` กลับเป็น `1/1 Running` ทั้งสองตัว และทดสอบ `curl` ไปที่ `/` และ `/api/courses` ได้ HTTP `200`
- **สรุปผล**: ผ่าน Readiness probe (`/readyz`) ไม่ผ่านจึงหยุดรับทราฟฟิก แต่ Liveness probe (`/healthz`) ไม่แตะ DB จึงไม่รีสตาร์ท Pod วนซ้ำ (`RESTARTS = 0`)

## 3. แยกค่าคอนฟิกด้วย ConfigMap (`backend-config`)
```bash
kubectl apply -f k8s/app/
kubectl exec -n sis deploy/backend -- env | grep -E "DB_|SEMESTER"
curl -s http://192.168.56.201/api/courses
```
- **ผล**: สร้าง ConfigMap `backend-config` ครบ 5 ค่า (`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `SEMESTER`) โดย `DB_PASSWORD` ยังดึงจาก `db-secret` เดิม `backend` rollout สำเร็จและ `/api/courses` ตอบ JSON ปกติ

## 4. Load Balance
```bash
for i in $(seq 20); do curl -s -o /dev/null http://192.168.56.201/api/courses; done
kubectl logs -l app=backend -n sis --prefix --tail=-1 --since=2m | grep courses | cut -d' ' -f1 | sort | uniq -c
```
- **ผลลัพธ์จริง**:
```text
     10 [pod/backend-7cb5c5c4b5-4bqhr/backend]
     10 [pod/backend-7cb5c5c4b5-7psd6/backend]
```
- **สรุปผล**: ผ่าน ยิงคำขอ 20 ครั้ง กระจายไปยัง Backend Pod ทั้ง 2 ตัวเท่ากัน (Pod ละ 10 คำขอ)

## 5. HPA ขยาย Pod ตอนยิงโหลด (`k6`, `load.js`)
| ช่วง | จำนวน Pod | CPU % (Target 50%) |
|---|---|---|
| ก่อนยิงโหลด | 2 | 2% |
| สูงสุดขณะยิงโหลด | 6 | 244% |
| หลังโหลดลด (Cooldown) | 2 | 3% |

- **ผลจาก `kubectl get hpa -n sis -w`**:
```text
NAME      REFERENCE            TARGETS       MINPODS   MAXPODS   REPLICAS   AGE
backend   Deployment/backend   cpu: 2%/50%   2         6         2          10d
backend   Deployment/backend   cpu: 217%/50% 2         6         2          10d
backend   Deployment/backend   cpu: 244%/50% 2         6         4          10d
backend   Deployment/backend   cpu: 209%/50% 2         6         6          10d
backend   Deployment/backend   cpu: 17%/50%  2         6         6          10d
backend   Deployment/backend   cpu: 3%/50%   2         6         2          10d
```
- **สรุปผล**: ผ่าน HPA ขยาย Pod จาก `2` เป็น `4` และสูงสุด `6` Pod เมื่อ CPU เกิน `50%` และลดกลับเหลือ `2` Pod อัตโนมัติหลังโหลดลดลง

## 6. Self-healing และ Rolling update
```bash
kubectl delete pod -l app=backend -n sis --wait=false && sleep 5 && kubectl get pods -n sis -l app=backend
kubectl rollout status deployment/backend -n sis
```
- **ผลลัพธ์จริง**:
```text
pod "backend-7cb5c5c4b5-7psd6" deleted from sis namespace
pod "backend-7cb5c5c4b5-g9zwt" deleted from sis namespace
NAME                       READY   STATUS              RESTARTS   AGE
backend-7cb5c5c4b5-7psd6   1/1     Terminating         0          89m
backend-7cb5c5c4b5-g9zwt   1/1     Terminating         0          25m
backend-7cb5c5c4b5-zdq9r   0/1     ContainerCreating   0          7s
backend-7cb5c5c4b5-zwmbg   0/1     Running             0          7s
Waiting for deployment "backend" rollout to finish: 0 of 2 updated replicas are available...
Waiting for deployment "backend" rollout to finish: 1 of 2 updated replicas are available...
deployment "backend" successfully rolled out
```
- **สรุปผล**: ผ่าน เมื่อลบ Pod `backend` ทั้ง 2 ตัว ระบบสร้าง Pod ใหม่ (`zdq9r`, `zwmbg`) ขึ้นมาทดแทนอัตโนมัติทันที (Self-healing) และ `kubectl rollout status` ยืนยันการอัปเดต Deployment (`v1` -> `v2`) สำเร็จครบทุก replica โดยระบบยังให้บริการได้ต่อเนื่อง

## 7. ลงทะเบียนวิชาเต็ม / ลงทะเบียนซ้ำ
- **ผล**:
  - วิชา `PH101` และ `MA101` ที่นั่งเต็มแล้ว ตอบ `409 Conflict` (`{"error":"ที่นั่งเต็ม"}`)
  - หมายเหตุ: รหัส `6401003` ใน DB จริงมี `CS101`, `CS201`, `EN101` อยู่แล้ว หากทดสอบลงทะเบียน `CS201` ซ้ำจะได้ `409 Conflict` (`{"error":"ลงทะเบียนวิชานี้แล้ว"}`)

## ปัญหาที่เจอและวิธีแก้
- **Postgres บน Ubuntu 26.04 ติด AppArmor (PR #11)**: ปรับตั้งค่าและ probe timeout ให้ Pod ฐานข้อมูลเริ่มทำงานได้ปกติ
- **Backend รีสตาร์ทวนเมื่อฐานข้อมูลไม่พร้อม (PR #12)**: แยก `/healthz` (ตรวจเฉพาะโปรเซสแอป) ออกจาก `/readyz` (ตรวจการเชื่อมต่อ PostgreSQL)

## 8. ทดสอบทำตาม README บนเครื่องสมาชิก (คนที่ 3)
- **ผู้ทดสอบ**: คนที่ 3 (ทดสอบกับ `main` ล่าสุดรวม PR #14 และ `README.md` ฉบับอัปเดต)
- **สภาพแวดล้อม**: เครื่องทดสอบของคนที่ 3 **ไม่ใช่ Docker Compose และไม่ใช่ cluster** ใช้ nginx ตั้งค่าเดียวกับ `app/frontend/nginx.conf` (ต่างแค่พอร์ต `8080`) เสิร์ฟ `dist/` และส่ง `/api` ไป Backend (Node) ที่ต่อ PostgreSQL 16 ซึ่งโหลด `db/schema.sql` และ `db/seed.sql`
- **ผลลัพธ์**:
  - `docker compose config` และ `ansible-playbook --syntax-check` ผ่าน
  - ทดสอบครบทุกหน้าบนพอร์ต `8080` ด้วยรหัส `6401001`–`6401003` ได้ GPAX `3.75` / `2.75` / `2.00` ถูกต้อง
  - ลงทะเบียน `CS201` ด้วย `6401003` ได้ `201 Created` และวิชาเต็ม (`PH101`, `MA101`) ได้ `409 Conflict`
  - ผลตรวจ `check-gateway.mjs` บนสภาพแวดล้อมนี้ (`http://localhost:8080`) ผ่าน `10/10` และรันซ้ำวันที่ 29 พ.ย. 2026 กับ `main` (`1f56bfe`) ผ่าน `10/10`

### 8.1 ตรวจผ่าน Gateway ด้วย `check-gateway.mjs`

สคริปต์ตรวจ 10 ข้อ: หน้าเว็บ, SPA fallback, ไฟล์ JS, `/api` ไป Backend, error 400, GPAX ของ `6401001`, GPA ทุกรหัสตรงเกณฑ์กลาง, รูปแบบวันและวันสอบ, รายวิชา, ลงทะเบียนวิชาเต็มได้ 409 (ส่งคำขอเฉพาะเมื่อวิชาเต็มแล้ว ข้อมูลไม่เปลี่ยน) บรรทัดแรกของผลแสดงเวลาและชื่อเครื่องที่รัน

```bash
node check-gateway.mjs http://192.168.56.201
```

| รันกับ | เส้นทาง | รันจาก | วันเวลา | ผล |
|---|---|---|---|---|
| เครื่องทดสอบคนที่ 3 (ไม่ใช่ compose, ไม่ใช่ cluster) | nginx `:8080` → backend → PostgreSQL | คนที่ 3 | 2026-11-29 21:35 | ผ่าน `10/10` |
| **Cluster จริง** | Traefik Ingress `192.168.56.201` → frontend / backend → postgres | _(เครื่องคนที่ 2 หรือ k8s-master)_ | _(รอรัน)_ | _(รอรัน)_ |

ภาพหน้าจอผลบน cluster: `docs/screenshots/check-gateway-cluster.png`

## 9. ทดสอบบน Docker Compose (Expected เทียบ Actual)

- **ชุดข้อมูลทดสอบ**: `db/seed.sql` (ข้อมูลสมมติ) รหัสนักเรียน `6401001`–`6401003`
- **วิธีเริ่มต้น**: `docker compose down -v && docker compose up --build -d` (ฐานข้อมูลว่างแล้วโหลด seed ใหม่ทุกครั้ง)
- **ผู้ทดสอบ**: คนที่ 1 (MacBook, 28 พ.ย. 2026) เรียก health ในคอนเทนเนอร์ด้วย `http://127.0.0.1:3000` เพราะ `localhost` ใน Alpine ต่อ backend ไม่ได้

| # | ทดสอบ | Expected | Actual | ผล |
|---|---|---|---|---|
| 1 | build และรันจากเครื่องสะอาด | 3 service ขึ้นครบ, postgres healthy | backend, frontend Up และ postgres-svc healthy | ผ่าน |
| 2 | GET /api/gpa (6401001) | 3.75 จาก 6 หน่วยกิต | `{"gpa":3.75,"total_credit":6}` | ผ่าน |
| 3 | GET /api/courses | MA101 และ PH101 เต็ม (seats 2, enrolled 2) | ตรงตามที่คาด | ผ่าน |
| 4 | GET /api/schedule (6401001) | วันสอบเป็นข้อความ YYYY-MM-DD ไม่เลื่อนวัน | 2026-12-16, 2026-12-17, 2026-12-18 | ผ่าน |
| 5 | /healthz และ /readyz ปกติ | ok / ready | `ok` / `ready` | ผ่าน |
| 6 | หยุด DB แล้วเรียก health | healthz ok, readyz 503, backend ไม่ล้ม | `ok`, `503`, backend ยัง Up | ผ่าน |
| 7 | เปิด DB กลับมา | readyz ready และ API ตอบข้อมูลได้ | `ready` และ /api/courses ได้ข้อมูล | ผ่าน |
| 8 | ลงทะเบียน CS201 (6401003) | สำเร็จและขึ้นในรายการที่ลงแล้ว | หน้าเว็บแสดง "ลงทะเบียน CS201 สำเร็จ" | ผ่าน |
| 9 | ลงทะเบียนซ้ำ | 409 ลงทะเบียนวิชานี้แล้ว | `[409]` | ผ่าน |
| 10 | ลงทะเบียนวิชาเต็ม (PH101) | 409 ที่นั่งเต็ม | `[409]` | ผ่าน |
| 11 | ลงทะเบียนวิชาที่ไม่มี (XX999) | 404 | `[404]` | ผ่าน |
| 12 | รีเฟรชหน้า /schedule | 200 | `200` | ผ่าน |
| 13 | Image บน Docker Hub (backend, frontend v2) | มี amd64 และ arm64 | มีทั้งสองสถาปัตยกรรม | ผ่าน |

## 10. ข้อจำกัดของระบบ

- ไม่มีระบบล็อกอิน ผู้ใช้ใส่รหัสนักเรียนเอง จึงดูข้อมูลของคนอื่นได้
- ฐานข้อมูลเป็น Deployment replica เดียวและใช้ PVC แบบ `local-path` ผูกกับ node เดียว จึงเป็นจุดล้มเหลวจุดเดียว ข้อมูลไม่หายเมื่อลบ Pod แต่ถ้า node นั้นเสียจะกู้ไม่ได้ถ้าไม่มี backup
- HPA ขยายเฉพาะ backend ส่วน frontend และฐานข้อมูลไม่ขยายอัตโนมัติ
- รหัสผ่านใน `docker-compose.yml` เป็นค่าสำหรับทดสอบในเครื่องเท่านั้น (บน K8s ใช้ Secret)
- ผลทดสอบ K8s ทำบน cluster ในเครือข่าย host-only (`192.168.56.201`) การทำซ้ำต้องแก้ IP และตัวเลขโหลด (k6, CPU%) ขึ้นกับสเปกเครื่อง
- ข้อมูลทั้งหมดเป็นข้อมูลสมมติ
