#!/usr/bin/env python3
"""flutter create 로 만들어진 android/ios 설정에 이 앱에 필요한 항목을 추가한다 (여러 번 실행해도 안전).
사용: python3 tools/patch_platforms.py app
- Android: INTERNET/위치/카메라 권한, 개발 서버(http) 접속 허용
- iOS: 개발 서버(http) 접속 허용, 로컬 네트워크/위치/카메라 사용 안내 문구
※ 개발용 설정. 실서비스에서는 https 서버를 쓰고 http 허용은 제거해야 한다.
"""
import re
import sys
from pathlib import Path

root = Path(sys.argv[1] if len(sys.argv) > 1 else 'app')


def patch_android():
    p = root / 'android/app/src/main/AndroidManifest.xml'
    if not p.exists():
        print('[건너뜀] AndroidManifest.xml 없음')
        return
    s = p.read_text(encoding='utf-8')
    changed = False
    if 'android.permission.INTERNET' not in s:
        s = s.replace('<application', '<uses-permission android:name="android.permission.INTERNET"/>\n    <application', 1)
        changed = True
    if 'usesCleartextTraffic' not in s:
        s = s.replace('<application', '<application\n        android:usesCleartextTraffic="true"', 1)
        changed = True
    for perm in ('ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'CAMERA'):
        if f'android.permission.{perm}' not in s:
            s = s.replace('<application', f'<uses-permission android:name="android.permission.{perm}"/>\n    <application', 1)
            changed = True
    if changed:
        p.write_text(s, encoding='utf-8')
    print('[ok] Android 설정', '수정함' if changed else '이미 적용됨')


def patch_ios():
    p = root / 'ios/Runner/Info.plist'
    if not p.exists():
        print('[건너뜀] Info.plist 없음')
        return
    s = p.read_text(encoding='utf-8')
    add = ''
    if 'NSAppTransportSecurity' not in s:
        add += ('\t<key>NSAppTransportSecurity</key>\n\t<dict>\n\t\t<key>NSAllowsArbitraryLoads</key>\n\t\t<true/>\n\t</dict>\n')
    if 'NSLocalNetworkUsageDescription' not in s:
        add += ('\t<key>NSLocalNetworkUsageDescription</key>\n\t<string>같은 Wi-Fi 의 리치 서버에 접속하기 위해 필요합니다.</string>\n')
    if 'NSLocationWhenInUseUsageDescription' not in s:
        add += ('\t<key>NSLocationWhenInUseUsageDescription</key>\n\t<string>요청 위치 등록과 도우미와의 거리 확인에 현재 위치를 사용합니다.</string>\n')
    if 'NSCameraUsageDescription' not in s:
        add += ('\t<key>NSCameraUsageDescription</key>\n\t<string>도움 완료 QR 을 스캔하기 위해 카메라를 사용합니다.</string>\n')
    if add:
        idx = s.rfind('</dict>')
        s = s[:idx] + add + s[idx:]
        p.write_text(s, encoding='utf-8')
    print('[ok] iOS 설정', '수정함' if add else '이미 적용됨')


patch_android()
patch_ios()
