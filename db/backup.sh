#!/usr/bin/env bash
# สำรองฐานข้อมูลด้วย pg_dump -> backups/sisdb_YYYYmmdd_HHMMSS.sql.gz
# ใช้: ./db/backup.sh                    (Postgres ที่ localhost)
set -euo pipefail

DB_HOST="${DB_HOST:-localhost}"
DB_PORT="${DB_PORT:-5432}"
DB_NAME="${DB_NAME:-sisdb}"
DB_USER="${DB_USER:-sis}"
export PGPASSWORD="${DB_PASSWORD:?ต้องตั้ง DB_PASSWORD}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP_DAYS="${KEEP_DAYS:-7}"

mkdir -p "$BACKUP_DIR"
FILE="$BACKUP_DIR/${DB_NAME}_$(date +%Y%m%d_%H%M%S).sql.gz"
pg_dump -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" --no-owner | gzip > "$FILE"
echo "สำรองสำเร็จ: $FILE"
find "$BACKUP_DIR" -name "${DB_NAME}_*.sql.gz" -mtime +"$KEEP_DAYS" -delete
