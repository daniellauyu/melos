#!/bin/sh
set -eu

bundle=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
deploy_dir=${MELOS_DEPLOY_DIR:-"$PWD"}
project=${MELOS_PROJECT:-melos}
mkdir -p "$deploy_dir"
deploy_dir=$(CDPATH='' cd -- "$deploy_dir" && pwd)
pointer="$deploy_dir/.melos-images"
lock="$deploy_dir/.melos-deploy.lock"
mkdir "$lock" || { echo "另一个部署操作正在执行，锁目录为 $lock" >&2; exit 1; }
trap 'rmdir "$lock"' EXIT

compose() {
  docker compose --project-directory "$deploy_dir" -p "$project" -f "$bundle/docker-compose.image.yml" "$@"
}

read_pointer() {
  if [ -f "$pointer" ]; then sed -n "${1}p" "$pointer"; fi
}

command=${1:-}
case "$command" in
  data-export|data-restore)
    test "$#" -eq 2
    case "$2" in /*) archive=$2 ;; *) archive="$PWD/$2" ;; esac
    export MELOS_IMAGE=${MELOS_IMAGE:-$(read_pointer 1)}
    export MELOS_IMAGE=${MELOS_IMAGE:-melos-local:existing}
    running=$(compose ps --status running -q melos)
    if [ "$command" = data-export ]; then
      content=${CONTENT_DIR:-"$deploy_dir/data/content"}
      state=${STATE_DIR:-"$deploy_dir/data/state"}
      test -f "$content/site.yml" && test -d "$state"
      test ! -e "$archive" || { echo '备份文件已存在。' >&2; exit 1; }
      stage=$(mktemp -d)
      restart=false
      cleanup() {
        if [ "$restart" = true ]; then compose start melos; fi
        rm -rf "$stage"
        rmdir "$lock"
      }
      trap cleanup EXIT
      if [ -n "$running" ]; then
        compose stop melos
        restart=true
      fi
      mkdir "$stage/content" "$stage/state"
      cp -pR "$content/." "$stage/content/"
      cp -pR "$state/." "$stage/state/"
      if [ "$restart" = true ]; then
        compose start melos
        restart=false
      fi
      (umask 077; set -C; tar -C "$stage" -czf - content state > "$archive")
      printf '迁移备份已保存：%s\n' "$archive"
      exit 0
    fi
    test -z "$running" || { echo '请先停止目标站点。' >&2; exit 1; }
    test -z "${CONTENT_DIR:-}${STATE_DIR:-}" || { echo '简化恢复入口使用默认 data 目录。' >&2; exit 1; }
    target="$deploy_dir/data"
    test ! -e "$target" || { echo '目标 data 目录必须不存在。' >&2; exit 1; }
    stage=$(mktemp -d "$deploy_dir/.melos-data.XXXXXX")
    trap 'rm -rf "$stage"; rmdir "$lock"' EXIT
    tar -tzf "$archive" > "$stage/names"
    tar -tvzf "$archive" > "$stage/types"
    awk '$0 !~ /^(content|state)(\/|$)/ || $0 ~ /(^|\/)\.\.(\/|$)|\\/ { exit 1 }' "$stage/names"
    awk '$0 !~ /^[-d]/ { exit 1 }' "$stage/types"
    mkdir "$stage/data"
    tar -xzf "$archive" --no-same-owner -C "$stage/data"
    test -f "$stage/data/content/site.yml" && test -d "$stage/data/state"
    mv "$stage/data" "$target"
    printf '迁移数据已恢复：%s\n' "$target"
    exit 0
    ;;
esac
case "$command" in
  load)
    test "$#" -eq 1
    (
      cd "$bundle"
      if command -v sha256sum >/dev/null 2>&1; then sha256sum -c SHA256SUMS
      else shasum -a 256 -c SHA256SUMS; fi
    )
    candidate=$(cat "$bundle/image.ref")
    docker load -i "$bundle/image.tar"
    ;;
  use) test "$#" -eq 2 && candidate=$2 ;;
  rollback) test "$#" -eq 1 && candidate=$(read_pointer 2) ;;
  *) echo '用法：sh deploy.sh load | use <本地镜像> | rollback | data-export <归档> | data-restore <归档>' >&2; exit 2 ;;
esac
test -n "$candidate" || { echo '没有可用镜像。' >&2; exit 1; }
export MELOS_IMAGE="$candidate"
image_id=$(docker image inspect --format '{{.Id}}' "$candidate")
previous=$(read_pointer 2)
container=$(compose ps -a -q melos)
fallback=''
if [ -n "$container" ]; then
  active=$(docker inspect --format '{{.Image}}' "$container")
  if [ "$active" != "$image_id" ]; then
    fallback="melos-local-rollback:${active#sha256:}"
    docker image tag "$active" "$fallback"
  fi
fi

if ! compose up -d --no-build --pull never --wait --wait-timeout "${MELOS_HEALTH_TIMEOUT:-90}"; then
  if [ -n "$fallback" ]; then
    echo '候选镜像未通过健康检查，正在恢复上一镜像。' >&2
    MELOS_IMAGE="$fallback" compose up -d --no-build --pull never --wait --wait-timeout "${MELOS_HEALTH_TIMEOUT:-90}"
  elif [ -z "$container" ]; then
    compose stop melos
  fi
  exit 1
fi

tmp="$deploy_dir/.melos-images.$$"
(umask 077; printf '%s\n%s\n' "$candidate" "${fallback:-$previous}" > "$tmp")
mv -f "$tmp" "$pointer"
printf 'Melos 已就绪：%s\n' "$candidate"
