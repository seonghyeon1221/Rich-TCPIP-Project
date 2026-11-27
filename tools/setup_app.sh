#!/usr/bin/env bash
# 리치 앱 설치/동기화 스크립트 (rich-server 폴더에서 실행: bash tools/setup_app.sh)
#  - app/ 이 없으면 flutter create 로 iOS/Android 프로젝트를 만든다
#  - app_src/ 의 코드를 app/ 으로 복사한다 (여러 번 실행해도 안전, 단계가 올라갈 때마다 다시 실행)
#  - 플랫폼 설정 패치 → flutter pub get → flutter analyze
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v flutter >/dev/null 2>&1; then
  echo "flutter 명령을 찾을 수 없습니다. Flutter 설치/PATH 를 확인하세요." >&2
  exit 1
fi

if [ ! -d app ]; then
  echo "[1/4] Flutter 프로젝트 생성 (iOS/Android)"
  flutter create --org com.rich --project-name rich_app --platforms=ios,android app
else
  echo "[1/4] app/ 이미 있음 — 생성 건너뜀"
fi

# 크롬(웹)으로도 띄워 시뮬레이터와 함께 두 계정으로 테스트할 수 있게 web 플랫폼 추가 (이미 있으면 건너뜀)
if [ ! -d app/web ]; then
  echo "      web 플랫폼 추가 (크롬 테스트용)"
  flutter create --org com.rich --project-name rich_app --platforms=web app \
    || echo "[경고] web 플랫폼 추가에 실패했습니다. iOS/Android 로만 진행합니다."
fi

echo "[2/4] 코드 복사 (app_src → app)"
rm -f app/test/widget_test.dart
cp app_src/pubspec.yaml app/pubspec.yaml
cp app_src/analysis_options.yaml app/analysis_options.yaml
rm -rf app/lib
cp -R app_src/lib app/lib
# 폰트 등 앱에 넣는 파일 (pubspec.yaml 의 fonts/assets 가 이 폴더를 가리킨다)
rm -rf app/assets
if [ -d app_src/assets ]; then cp -R app_src/assets app/assets; fi

echo "[3/4] 플랫폼 설정 패치"
python3 tools/patch_platforms.py app

# 앱 아이콘: tools/icon/platform 의 PNG 를 iOS / Android(적응형 포함) / 웹 폴더에 덮어쓴다 (없는 플랫폼은 건너뜀)
for p in ios android web; do
  if [ -d "app/$p" ] && [ -d "tools/icon/platform/$p" ]; then cp -R "tools/icon/platform/$p/." "app/$p/"; fi
done
echo "      앱 아이콘 적용"

echo "[4/4] 패키지 설치 + 앱 아이콘 + 분석"
(cd app && flutter pub get && dart run flutter_launcher_icons && flutter analyze)

echo
echo "완료. 실행: cd app && flutter run   (시뮬레이터/기기 선택)"
echo "      크롬으로 두 번째 계정: cd app && flutter run -d chrome --web-port=8080"
