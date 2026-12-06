#!/usr/bin/env bash
# Smart AI production bootstrap for Ubuntu 22.04 / 24.04.
# Usage:
#   DOMAIN=demo.example.com bash bootstrap.sh /root/smartai-src.zip
# The zip must contain the project at its root, including a deploy/ directory.

set -Eeuo pipefail

# Optional key/value file uploaded next to this script:
#   DOMAIN=... ADMIN_TOKEN=... DEEPSEEK_API_KEY=... DASHSCOPE_API_KEY=...
#   BOCHA_API_KEY=... TAVILY_API_KEY=... SERPER_API_KEY=... WEB_SEARCH_PROVIDER=...
# 只更新这个文件里明确出现的键，其余保持 $APP_ROOT/deploy/.env 里的原值。
ENV_FILE="${SMART_AI_ENV_FILE:-/root/smartai.env}"
if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
fi

DOMAIN="${DOMAIN:-}"
SRC_ZIP="${1:-/root/smartai-src.zip}"
APP_ROOT="/opt/smartai"

log() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

[ -n "$DOMAIN" ] || fail "DOMAIN is required, e.g. DOMAIN=demo.example.com bash bootstrap.sh"
[ -f "$SRC_ZIP" ] || fail "source zip not found: $SRC_ZIP"

log "1/7 install base packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl unzip ufw gnupg lsb-release

log "2/7 ensure 2G swap (Next.js build needs headroom on 2C2G)"
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo "swap enabled"
else
  echo "swap already present"
fi

log "3/7 install Docker Engine and Compose v2"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh -s -- --mirror Aliyun || true
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "get.docker.com failed, falling back to Aliyun Docker CE repo"
  . /etc/os-release
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://mirrors.aliyun.com/docker-ce/linux/ubuntu/gpg \
    | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://mirrors.aliyun.com/docker-ce/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi

systemctl enable --now docker
docker --version

if ! docker compose version >/dev/null 2>&1; then
  echo "Compose v2 missing, trying docker-compose-plugin"
  apt-get install -y docker-compose-plugin || true
fi
docker compose version || fail "docker compose v2 is required"

log "4/7 open firewall ports 22/80/443"
SSH_PORT="$(printf '%s' "${SSH_CONNECTION:-}" | awk '{print $4}')"
[ -n "${SSH_PORT:-}" ] && ufw allow "${SSH_PORT}/tcp" || ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

log "5/7 unpack source"
mkdir -p "$APP_ROOT"
unzip -oq "$SRC_ZIP" -d "$APP_ROOT"
[ -f "$APP_ROOT/Dockerfile" ] || fail "Dockerfile missing after unzip; check zip layout"
[ -f "$APP_ROOT/deploy/docker-compose.prod.yml" ] || fail "deploy files missing after unzip"

log "6/7 configure environment and build"
cd "$APP_ROOT/deploy"

ENV_OUT="$APP_ROOT/deploy/.env"
# 重新部署时保留已有配置：以前这里是整份覆盖，重跑一次就会把没在
# deploy.ps1 命令行上传的密钥（DashScope、博查等）抹掉，并轮换 ADMIN_TOKEN。
# 现在只更新本次明确提供的值，其余原样保留。
[ -f "$ENV_OUT" ] || : > "$ENV_OUT"
chmod 600 "$ENV_OUT"

set_env() {
  local key="$1" value="$2"
  if grep -q "^${key}=" "$ENV_OUT"; then
    sed -i "s|^${key}=.*|${key}=${value}|" "$ENV_OUT"
  else
    printf '%s=%s\n' "$key" "$value" >> "$ENV_OUT"
  fi
}

set_env DOMAIN "$DOMAIN"

# Never ship an empty admin token: an unset ADMIN_TOKEN makes /admin/policies
# writable by anyone who finds the URL. 已有值优先，避免重跑部署后口令突然变化。
if [ -n "${ADMIN_TOKEN:-}" ]; then
  set_env ADMIN_TOKEN "$ADMIN_TOKEN"
elif grep -qE '^ADMIN_TOKEN=.+' "$ENV_OUT"; then
  echo "kept the existing ADMIN_TOKEN from $ENV_OUT"
else
  ADMIN_TOKEN="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  echo "ADMIN_TOKEN was not supplied, generated one:"
  echo "  $ADMIN_TOKEN"
  echo "  (stored in $ENV_OUT; keep it, it is required for policy writes)"
  set_env ADMIN_TOKEN "$ADMIN_TOKEN"
fi

if [ -n "${DEEPSEEK_API_KEY:-}" ]; then set_env DEEPSEEK_API_KEY "$DEEPSEEK_API_KEY"; fi
if [ -n "${DEEPSEEK_MODEL:-}" ]; then set_env DEEPSEEK_MODEL "$DEEPSEEK_MODEL"; fi

# 百炼：图片字段抽取 / 检索重排 / 政策向量化，一个 Key 覆盖三项。
if [ -n "${DASHSCOPE_API_KEY:-}" ]; then set_env DASHSCOPE_API_KEY "$DASHSCOPE_API_KEY"; fi
# 联网核对通道：任填一个即可，未传的通道保持服务器原值。
if [ -n "${BOCHA_API_KEY:-}" ]; then set_env BOCHA_API_KEY "$BOCHA_API_KEY"; fi
if [ -n "${TAVILY_API_KEY:-}" ]; then set_env TAVILY_API_KEY "$TAVILY_API_KEY"; fi
if [ -n "${SERPER_API_KEY:-}" ]; then set_env SERPER_API_KEY "$SERPER_API_KEY"; fi
if [ -n "${WEB_SEARCH_PROVIDER:-}" ]; then set_env WEB_SEARCH_PROVIDER "$WEB_SEARCH_PROVIDER"; fi

# 构建放到独立会话里跑：npm ci + next build 要好几分钟，这段时间里 SSH 一旦被重置，
# 前台命令会收到 SIGHUP 被一起杀掉（表现为 “exit code: 146” 或 Connection reset）。
# 用 setsid 脱离会话后，断线不影响构建，重连回来 tail 日志就能看到结果，不用从头再来。
BUILD_LOG="$APP_ROOT/deploy/build.log"
: > "$BUILD_LOG"
setsid bash -c "cd '$APP_ROOT/deploy' && docker compose -f docker-compose.prod.yml up -d --build" \
  >> "$BUILD_LOG" 2>&1 < /dev/null &
BUILD_PID=$!
echo "build started (pid $BUILD_PID); log: $BUILD_LOG"

WAITED=0
while kill -0 "$BUILD_PID" 2>/dev/null && [ "$WAITED" -lt 1200 ]; do
  sleep 10
  WAITED=$((WAITED + 10))
done

if kill -0 "$BUILD_PID" 2>/dev/null; then
  echo "build still running after 20 min; tail $BUILD_LOG for progress"
else
  echo "--- last build output ---"
  tail -n 25 "$BUILD_LOG"
fi

log "7/7 wait for the app health endpoint"
# 只在“这一次拉起的新容器”内部做检查。
# 原来 curl 宿主机 127.0.0.1:3000：端口被别的进程占着时会打到旧进程上，
# 于是容器根本没起来也照样打印 “app is healthy”，把人骗过去。
HEALTHY=0
APP_CID=""
for _ in $(seq 1 60); do
  APP_CID="$(docker compose -f docker-compose.prod.yml ps -q app 2>/dev/null || true)"
  if [ -n "$APP_CID" ] && docker exec "$APP_CID" node -e \
    "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" \
    >/dev/null 2>&1; then
    HEALTHY=1
    break
  fi
  sleep 2
done

if [ "$HEALTHY" -eq 1 ]; then
  echo "app is healthy:"
  docker exec "$APP_CID" node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.text()).then(t=>console.log(t))"
else
  echo "app did not become healthy in 120s; showing state and logs"
  docker compose -f docker-compose.prod.yml ps || true
  docker compose -f docker-compose.prod.yml logs --tail=80 app || true
fi

echo
docker compose -f docker-compose.prod.yml ps
echo
echo "Public URL: https://$DOMAIN"
echo "If the certificate is not ready, wait 30-60s and run:"
echo "  curl -I https://$DOMAIN"
echo
echo "Useful commands:"
echo "  cd $APP_ROOT/deploy && docker compose -f docker-compose.prod.yml logs -f --tail=100"
echo "  cd $APP_ROOT/deploy && docker compose -f docker-compose.prod.yml restart"
