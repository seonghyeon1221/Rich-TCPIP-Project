@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
cd /d "%~dp0"

rem 리치 서버 끄기 (Windows) - start-server.bat 로 켠 서버를 끕니다

if not exist ".server.pid" (
  echo 실행 중인 서버 기록이 없습니다 ^(.server.pid 없음^). 이미 꺼져 있을 수 있어요.
  echo 서버 창이 남아 있다면 그 창에서 Ctrl+C 를 누르세요.
  pause
  exit /b 0
)

set /p PID=<.server.pid
tasklist /FI "PID eq !PID!" 2>nul | find "!PID!" >nul
if errorlevel 1 (
  echo 서버가 이미 꺼져 있습니다.
  del ".server.pid" >nul 2>nul
  pause
  exit /b 0
)

taskkill /PID !PID! /T /F >nul 2>nul
if errorlevel 1 (
  echo [오류] 서버를 끄지 못했습니다 ^(PID !PID!^). 서버 창에서 Ctrl+C 를 누르세요.
  pause
  exit /b 1
)
del ".server.pid" >nul 2>nul
echo 서버를 껐습니다.
timeout /t 2 >nul
