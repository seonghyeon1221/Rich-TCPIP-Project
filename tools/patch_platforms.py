#!/usr/bin/env python3
"""flutter create 로 만들어진 android/ios 설정에 이 앱에 필요한 항목을 추가한다 (여러 번 실행해도 안전).
사용: python3 tools/patch_platforms.py app
- Android: INTERNET/위치/카메라 권한, 개발 서버(http) 접속 허용
- iOS: 개발 서버(http) 접속 허용, 로컬 네트워크/위치/카메라 사용 안내 문구
- 푸시(FCM): Android 13+ 알림 권한 선언. android/app/google-services.json 이 있으면 Gradle 에 google-services 플러그인도 추가
  (이 파일은 Firebase 콘솔에서 받아 직접 넣는 것이며 저장소에 올리지 않는다 — .gitignore 에 들어 있음)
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
    for perm in ('ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'CAMERA', 'POST_NOTIFICATIONS'):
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
    if 'NSPhotoLibraryUsageDescription' not in s:
        add += ('\t<key>NSPhotoLibraryUsageDescription</key>\n\t<string>프로필 사진을 고르기 위해 사진 보관함을 사용합니다.</string>\n')
    if add:
        idx = s.rfind('</dict>')
        s = s[:idx] + add + s[idx:]
        p.write_text(s, encoding='utf-8')
    print('[ok] iOS 설정', '수정함' if add else '이미 적용됨')


def insert_after(text, pattern, line_fn):
    """pattern 에 맞는 첫 줄 바로 뒤에 같은 들여쓰기로 한 줄 추가. 맞는 줄이 없으면 None"""
    lines = text.split('\n')
    for i, ln in enumerate(lines):
        if re.search(pattern, ln):
            indent = re.match(r'\s*', ln).group(0)
            lines.insert(i + 1, indent + line_fn(ln))
            return '\n'.join(lines)
    return None


def patch_firebase():
    """google-services.json 이 있을 때만 Gradle 에 google-services 플러그인을 추가한다 (없으면 푸시 없이 빌드)."""
    if not (root / 'android/app/google-services.json').exists():
        print('[안내] android/app/google-services.json 없음 → 푸시(FCM) 없이 빌드합니다 (README 의 "푸시 알림 켜기" 참고)')
        return
    plugin_id = 'com.google.gms.google-services'
    version = '4.4.2'
    done = []
    for name in ('settings.gradle.kts', 'settings.gradle'):
        p = root / 'android' / name
        if not p.exists():
            continue
        s = p.read_text(encoding='utf-8')
        if plugin_id in s:
            done.append(name)
            break
        kts = name.endswith('.kts')
        new = insert_after(
            s, r'com\.android\.application',
            (lambda _l: f'id("{plugin_id}") version "{version}" apply false') if kts else (lambda _l: f'id "{plugin_id}" version "{version}" apply false'),
        )
        if new:
            p.write_text(new, encoding='utf-8')
            done.append(name)
        break
    for name in ('build.gradle.kts', 'build.gradle'):
        p = root / 'android/app' / name
        if not p.exists():
            continue
        s = p.read_text(encoding='utf-8')
        if plugin_id in s:
            done.append('app/' + name)
            break
        kts = name.endswith('.kts')
        mk = (lambda _l: f'id("{plugin_id}")') if kts else (lambda _l: f'id "{plugin_id}"')
        new = insert_after(s, r'dev\.flutter\.flutter-gradle-plugin', mk) or insert_after(s, r'com\.android\.application', mk)
        if new:
            p.write_text(new, encoding='utf-8')
            done.append('app/' + name)
        break
    if len(done) == 2:
        print('[ok] Android Gradle 에 google-services 플러그인 적용됨')
    else:
        print('[경고] Gradle 파일 형식이 달라 google-services 플러그인을 자동으로 추가하지 못했습니다. README 의 수동 설정을 따라 주세요.')


def patch_web():
    """크롬(웹) 탭 제목·설명을 앱 이름으로 (flutter create 기본값 rich_app 대신). 여러 번 실행해도 안전."""
    p = root / 'web/index.html'
    if not p.exists():
        return
    s = p.read_text(encoding='utf-8')
    new = s.replace('<title>rich_app</title>', '<title>리치</title>')
    new = new.replace('content="A new Flutter project."', 'content="같은 Wi-Fi 사람끼리 가볍게 돕는 앱"')
    new = new.replace('name="apple-mobile-web-app-title" content="rich_app"', 'name="apple-mobile-web-app-title" content="리치"')
    if new != s:
        p.write_text(new, encoding='utf-8')
    m = root / 'web/manifest.json'
    if m.exists():
        t = m.read_text(encoding='utf-8')
        t2 = t.replace('"name": "rich_app"', '"name": "리치"').replace('"short_name": "rich_app"', '"short_name": "리치"')
        if t2 != t:
            m.write_text(t2, encoding='utf-8')
    print('[ok] 웹 탭 제목: 리치')


patch_android()
patch_ios()
patch_firebase()
patch_web()
