#!/bin/sh
# Копия базы: сразу после запуска и дальше раз в сутки. Хранятся последние 14, каждая проверена чтением.
# Восстановление описано в docs/ARCHITECTURE.md.
set -u
cd /backups || exit 1
while true; do
  if [ -z "$(find . -name 'marketpro-*.dump' -mmin -1430)" ]; then
    name="marketpro-$(date +%Y%m%d-%H%M).dump"
    if pg_dump -Fc -f "$name.part" && pg_restore -l "$name.part" >/dev/null; then
      mv "$name.part" "$name"
      echo "saved $name"
    else
      rm -f "$name.part"
      echo "backup failed, next try in 10 minutes" >&2
    fi
    ls -1t marketpro-*.dump 2>/dev/null | tail -n +15 | xargs -r rm -f --
  fi
  sleep 600
done
