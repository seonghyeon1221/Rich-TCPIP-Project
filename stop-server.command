#!/bin/bash
# 리치 서버 끄기 (macOS) — start-server.command 로 켠 서버를 끕니다
cd "$(dirname "$0")" || exit 1
if [ ! -f .server.pid ]; then
  echo "실행 중인 서버 기록이 없습니다 (.server.pid 없음). 이미 꺼져 있을 수 있어요."
  sleep 2; exit 0
fi
PID="$(cat .server.pid)"
if ! kill -0 "$PID" 2>/dev/null; then
  echo "서버가 이미 꺼져 있습니다."; rm -f .server.pid; sleep 2; exit 0
fi
kill -TERM "$PID"   # 정상 종료 (DB 연결 정리 후 꺼짐)
for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done
kill -0 "$PID" 2>/dev/null && kill -KILL "$PID"
rm -f .server.pid
echo "서버를 껐습니다."
sleep 2
