#!/usr/bin/env bash
# 리치 앱 설치 파일 만들기 (rich-server 폴더에서 실행: bash tools/build_app.sh)
#  - Android: dist/rich.apk  (폰에 옮겨서 설치하는 파일)
#  - iOS 는 Apple 서명이 필요해서 설치 파일(.ipa)을 만들 수 없습니다 → 맨 아래 안내 참고
set -euo pipefail
cd "$(dirname "$0")/.."

command -v flutter >/dev/null 2>&1 || { echo "flutter 명령을 찾을 수 없습니다." >&2; exit 1; }

echo "[1/4] 코드/플랫폼 설정 동기화"
bash tools/setup_app.sh

echo "[2/4] 앱 이름을 '리치' 로 설정 (Android)"
MANIFEST=app/android/app/src/main/AndroidManifest.xml
sed -i.bak 's/android:label="rich_app"/android:label="리치"/' "$MANIFEST" && rm -f "$MANIFEST.bak"

echo "[3/4] APK 빌드 (release)"
(cd app && flutter build apk --release)

echo "[4/4] dist/ 로 복사"
mkdir -p dist
cp app/build/app/outputs/flutter-apk/app-release.apk dist/rich.apk
ls -lh dist/rich.apk

cat <<'MSG'

완료: dist/rich.apk
 - 안드로이드 폰으로 옮겨서(USB, 메신저 등) 열면 설치됩니다. ('출처를 알 수 없는 앱' 허용 필요)
 - 폰과 서버(이 Mac)는 같은 Wi-Fi 여야 하고, 앱의 '서버 주소 설정'에 http://<Mac 의 IP>:3000 을 넣으세요.
   (서버를 켜면 '같은 Wi-Fi 기기에서 접속: http://192.168.x.x:3000' 이 출력됩니다)

iOS (아이폰) 는 설치 파일을 따로 줄 수 없습니다. Apple 서명이 필요해서, 아이폰을 Mac 에 연결하고
  cd app && flutter run --release -d <아이폰>
으로 직접 설치하세요. (무료 Apple ID 로 설치한 앱은 7일 뒤 만료됩니다. Xcode 에서 Signing 팀 설정 필요)
MSG
