#!/usr/bin/env bash
# กู้คืนจากไฟล์สำรอง (ล้าง schema public เดิมทิ้งก่อน แล้วโหลดไฟล์สำรองกลับ)
# ใช้: ./db/restore.sh backups/sisdb_20261118_120000.sql.gz
set -euo pipefail

FILE="${1:?ระบุไฟล์สำรอง เช่น ./db/restore.sh backups/xxx.sql.gz}"
DB_HOST="${DB_HOST:-localhost}"
DB_PORT="${DB_PORT:-5432}"
DB_NAME="${DB_NAME:-sisdb}"
DB_USER="${DB_USER:-sis}"
export PGPASSWORD="${DB_PASSWORD:?ต้องตั้ง DB_PASSWORD}"

# 1) ล้างของเดิม  2) โหลดจากไฟล์สำรอง
psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 \
  -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
gunzip -c "$FILE" | psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1
echo "กู้คืนสำเร็จจาก $FILE"
