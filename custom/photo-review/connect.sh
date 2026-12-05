#!/bin/sh
set -eu
PATH=/usr/sbin:/usr/bin:/sbin:/bin

base=$(dirname "$0")
network=immich-photo-review-offline
exec 9>"$base/status/refresh.lock"
flock -n 9 || exit 0

if ! docker network inspect "$network" >/dev/null 2>&1; then
  docker network create --internal --ipv6=false \
    --opt com.docker.network.bridge.gateway_mode_ipv4=isolated \
    --opt com.docker.network.bridge.gateway_mode_ipv6=isolated "$network" >/dev/null
fi
test "$(docker network inspect --format '{{.Internal}}' "$network")" = true
test "$(docker network inspect --format '{{index .Options "com.docker.network.bridge.gateway_mode_ipv4"}}' "$network")" = isolated
test "$(docker network inspect --format '{{index .Options "com.docker.network.bridge.gateway_mode_ipv6"}}' "$network")" = isolated

if [ "$(docker inspect --format "{{if index .NetworkSettings.Networks \"$network\"}}yes{{end}}" ix-immich-server-1)" != yes ]; then
  docker network connect --alias immich-photo-source "$network" ix-immich-server-1
fi

status=busy
if curl --noproxy '*' -fsS --max-time 4 http://100.72.226.91:20129/health |
  python3 -c 'import json,sys; v=json.load(sys.stdin); sys.exit(any(v["active"].values()) or any(v["queued"].values()))' 2>/dev/null; then
  status=idle
fi
temporary=$(mktemp "$base/status/priority.XXXXXX")
trap 'rm -f "$temporary"' EXIT HUP INT TERM
printf '%s %s\n' "$(date +%s)" "$status" >"$temporary"
chmod 0644 "$temporary"
mv -f "$temporary" "$base/status/priority"
