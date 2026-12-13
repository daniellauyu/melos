#!/bin/sh
set -eu

project_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$project_dir"

case "${1:-docker}" in
  docker)
    docker compose version >/dev/null
    docker compose up --detach --build --wait --wait-timeout 90 melos
    published=$(docker compose port melos 3000)
    printf 'Melos 首次安装入口：http://localhost:%s/admin/setup\n' "${published##*:}"
    ;;
  node)
    command -v node >/dev/null
    command -v npm >/dev/null
    npm ci --engine-strict
    npm run build
    printf 'Melos 首次安装入口：http://localhost:%s/admin/setup\n' "${PORT:-3000}"
    exec npm start
    ;;
  *)
    printf '用法：./scripts/install.sh [docker|node]\n' >&2
    exit 2
    ;;
esac
