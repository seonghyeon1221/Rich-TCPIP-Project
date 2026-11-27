@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title Rich Server
cd /d "%~dp0"

rem ============================================================
rem  리치 서버 켜기 (Windows) - 더블클릭해서 실행
rem   1) Node.js / .env 확인
rem   2) 처음이면 패키지 설치 (npm install)
rem   3) DB 준비 / 업데이트 (npm run db:init, 여러 번 실행해도 안전)
rem   4) 크롬용 웹 앱이 없고 Flutter 가 있으면 빌드
rem   5) 서버 실행 - 화면에 이 PC 의 실제 접속 주소가 나옵니다
rem  끄기: stop-server.bat (또는 이 창에서 Ctrl+C)
rem ============================================================

where node >nul 2>nul
if errorlevel 1 (
  echo [오류] Node.js 가 설치되어 있지 않습니다. https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 실행하세요.
  pause
  exit /b 1
)

if not exist ".env" (
  echo [오류] .env 파일이 없습니다. .env.example 을 복사해 .env 를 만들고 값을 채운 뒤 다시 실행하세요.
  echo        예: copy .env.example .env
  pause
  exit /b 1
)

if exist ".server.pid" (
  set /p OLDPID=<.server.pid
  tasklist /FI "PID eq !OLDPID!" 2>nul | find "!OLDPID!" >nul
  if not errorlevel 1 (
    echo [안내] 서버가 이미 실행 중입니다 ^(PID !OLDPID!^). 다시 켜려면 먼저 stop-server.bat 로 끄세요.
    pause
    exit /b 1
  )
  del ".server.pid" >nul 2>nul
)

if not exist "node_modules" (
  echo [1/3] 처음 실행: 서버 패키지를 설치합니다...
  call npm install
  if errorlevel 1 (
    echo [오류] 패키지 설치에 실패했습니다. 인터넷 연결을 확인하세요.
    pause
    exit /b 1
  )
)

echo [2/3] DB 준비 / 업데이트 확인...
call npm run db:init --silent
if errorlevel 1 (
  echo [경고] DB 준비에 실패했습니다. MySQL 이 켜져 있는지, .env 의 DB_ADMIN_USER / DB_ADMIN_PASSWORD 를 확인하세요.
  echo        서버는 그대로 켜 봅니다.
)

if not exist "app\build\web\index.html" (
  where flutter >nul 2>nul
  if not errorlevel 1 (
    where bash >nul 2>nul
    if not errorlevel 1 (
      echo [3/3] 크롬용 웹 앱을 빌드합니다 ^(처음 한 번, 몇 분 걸려요^)...
      call npm run web:build
    ) else (
      echo [안내] 크롬용 웹 앱을 빌드하려면 Git Bash 가 필요합니다. Git for Windows 설치 후 npm run web:build
    )
  ) else (
    echo [안내] Flutter 가 없어 크롬용 웹 앱은 건너뜁니다. 폰 앱 접속은 그대로 됩니다.
  )
)

echo.
node src\server.js
echo.
echo 서버가 꺼졌습니다.
pause
