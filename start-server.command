#!/bin/bash
# 리치 서버 켜기 (macOS) — Finder 에서 더블클릭. 끄기: stop-server.command 또는 이 창에서 Ctrl+C
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  # nvm 으로 설치한 Node 도 찾는다 (더블클릭 실행은 터미널 설정을 안 읽을 수 있음)
  [ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh"
fi
command -v node >/dev/null 2>&1 || { echo "[오류] Node.js 가 없습니다. https://nodejs.org 에서 LTS 를 설치하세요."; read -r -p "Enter 를 누르면 닫힙니다"; exit 1; }
[ -f .env ] || { echo "[오류] .env 파일이 없습니다. cp .env.example .env 후 값을 채우세요."; read -r -p "Enter 를 누르면 닫힙니다"; exit 1; }

if [ -f .server.pid ] && kill -0 "$(cat .server.pid)" 2>/dev/null; then
  echo "[안내] 서버가 이미 실행 중입니다 (PID $(cat .server.pid)). 다시 켜려면 먼저 stop-server.command 로 끄세요."
  read -r -p "Enter 를 누르면 닫힙니다"; exit 1
fi
rm -f .server.pid

if [ ! -d node_modules ]; then
  echo "[1/3] 처음 실행: 서버 패키지를 설치합니다..."
  npm install || { echo "[오류] 패키지 설치 실패"; read -r -p "Enter"; exit 1; }
fi

echo "[2/3] DB 준비 / 업데이트 확인..."
npm run db:init --silent || echo "[경고] DB 준비 실패 — MySQL 실행 여부와 .env 의 DB_ADMIN_* 를 확인하세요. 서버는 그대로 켜 봅니다."

if [ ! -f app/build/web/index.html ]; then
  if command -v flutter >/dev/null 2>&1; then
    echo "[3/3] 크롬용 웹 앱을 빌드합니다 (처음 한 번, 몇 분 걸려요)..."
    npm run web:build || echo "[경고] 웹 앱 빌드 실패 — 폰 앱 접속은 그대로 됩니다."
  else
    echo "[안내] Flutter 가 없어 크롬용 웹 앱은 건너뜁니다. 폰 앱 접속은 그대로 됩니다."
  fi
fi

echo
node src/server.js
echo
read -r -p "서버가 꺼졌습니다. Enter 를 누르면 닫힙니다"
