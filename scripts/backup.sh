#!/usr/bin/env bash
# Daily backup: PostgreSQL dump + object storage mirror. Cron example:
#   15 3 * * * cd /opt/rubato && ./scripts/backup.sh >> backups/backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
TS=$(date +%Y%m%d-%H%M%S)
mkdir -p backups/db backups/storage
docker compose exec -T postgres pg_dump -U rubato -Fc rubato > "backups/db/rubato-$TS.dump"
# mirror the bucket (versioning is also enabled on MinIO, so deletions are recoverable)
docker run --rm --network "$(basename "$PWD")_default" -v "$PWD/backups/storage:/backup" --entrypoint /bin/sh minio/mc -c \
  "mc alias set src http://minio:9000 $S3_ACCESS_KEY $S3_SECRET_KEY >/dev/null && mc mirror --overwrite --remove src/$S3_BUCKET /backup"
find backups/db -name '*.dump' -mtime +14 -delete
echo "[$TS] backup ok: $(du -sh backups | cut -f1)"
# Restore: docker compose exec -T postgres pg_restore -U rubato -d rubato --clean < backups/db/rubato-XXXX.dump
