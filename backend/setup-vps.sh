#!/usr/bin/env bash
set -euo pipefail

# Setup script for Burner Backend (24/7 systemd service + Cloudflare Tunnel)
# Usage on Ubuntu/Debian VPS (run as root or with sudo):
#   curl -fsSL https://raw.githubusercontent.com/pankajjoshi-07/buner/main/backend/setup-vps.sh | sudo bash
# Optional permanent Cloudflare Named Tunnel:
#   curl -fsSL https://raw.githubusercontent.com/pankajjoshi-07/buner/main/backend/setup-vps.sh | sudo CLOUDFLARE_TUNNEL_TOKEN="YOUR_TOKEN" bash

APP_DIR="/opt/buner"
REPO_URL="https://github.com/pankajjoshi-07/buner.git"
PORT="${PORT:-3000}"

if [ "$(id -u)" -ne 0 ]; then
  echo "Please run as root (use: sudo bash setup-vps.sh)"
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl git ca-certificates gnupg

# Install Node.js 20 LTS if missing or older than v18
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 18 ]; then
  mkdir -p /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_20.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  apt-get update -y
  apt-get install -y nodejs
fi

# Clone or update repository
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" fetch origin
  git -C "$APP_DIR" reset --hard origin/main
else
  git clone --depth 1 "$REPO_URL" "$APP_DIR"
fi

# Create 24/7 systemd service for Burner Backend
cat > /etc/systemd/system/burner-backend.service <<EOF
[Unit]
Description=Burner Backend API & Stream Proxy
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$APP_DIR/backend
Environment=NODE_ENV=production
Environment=HOST=0.0.0.0
Environment=PORT=$PORT
Environment=CORS_ORIGIN=*
ExecStart=/usr/bin/node $APP_DIR/backend/server.js
Restart=always
RestartSec=3
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable burner-backend
systemctl restart burner-backend

sleep 2
curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null && echo "Backend healthy on port $PORT"

# Install cloudflared if missing
if ! command -v cloudflared >/dev/null 2>&1; then
  ARCH="$(dpkg --print-architecture)"
  curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${ARCH}.deb" -o /tmp/cloudflared.deb
  dpkg -i /tmp/cloudflared.deb
  rm -f /tmp/cloudflared.deb
fi

if [ -n "${CLOUDFLARE_TUNNEL_TOKEN:-}" ]; then
  cloudflared service uninstall >/dev/null 2>&1 || true
  cloudflared service install "$CLOUDFLARE_TUNNEL_TOKEN"
  systemctl enable cloudflared
  systemctl restart cloudflared
  echo "Cloudflare Named Tunnel installed and running."
else
  cat > /etc/systemd/system/burner-quick-tunnel.service <<EOF
[Unit]
Description=Cloudflare Quick Tunnel for Burner Backend
After=burner-backend.service network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/bin/cloudflared tunnel --no-autoupdate --url http://127.0.0.1:$PORT
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable burner-quick-tunnel
  systemctl restart burner-quick-tunnel
  sleep 5
  TUNNEL_URL="$(journalctl -u burner-quick-tunnel -n 60 --no-pager | grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' | tail -n 1 || true)"
  echo ""
  echo "=========================================="
  echo "Burner Backend is LIVE 24/7!"
  if [ -n "$TUNNEL_URL" ]; then
    echo "Your Quick Tunnel HTTPS URL: $TUNNEL_URL"
  else
    echo "Check URL with: journalctl -u burner-quick-tunnel -n 50 --no-pager | grep trycloudflare"
  fi
  echo "For a permanent custom domain URL later, run:"
  echo "  sudo systemctl disable --now burner-quick-tunnel"
  echo "  sudo cloudflared service install YOUR_CLOUDFLARE_TUNNEL_TOKEN"
  echo "=========================================="
fi
