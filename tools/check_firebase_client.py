#!/usr/bin/env python3
"""
앱이 푸시 토큰을 받을 때 하는 첫 요청(Firebase Installations)을 이 Mac 에서 똑같이 보내 보고,
구글이 거절한다면 이유를 알려 준다.   사용: python3 tools/check_firebase_client.py
 - app/android/app/google-services.json 을 읽기만 하고, 키 값은 출력하지 않는다. 개인 정보는 보내지 않는다.
"""
import base64, json, os, secrets, sys, urllib.error, urllib.request

path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app', 'android', 'app', 'google-services.json')
try:
    d = json.load(open(path, encoding='utf-8'))
except Exception as e:
    print('❌ google-services.json 을 읽을 수 없습니다:', type(e).__name__)
    sys.exit(1)

pid = d['project_info']['project_id']
cl = [c for c in d['client'] if c['client_info']['android_client_info']['package_name'] == 'com.rich.rich_app']
if not cl:
    print('❌ google-services.json 에 패키지 com.rich.rich_app 이 없습니다. 콘솔에서 앱 등록 이름을 확인하세요.')
    sys.exit(1)
app_id = cl[0]['client_info']['mobilesdk_app_id']
key = cl[0]['api_key'][0]['current_key']

# Firebase Installation ID: 22자, 첫 글자가 c/d/e/f
fid = 'c' + base64.urlsafe_b64encode(secrets.token_bytes(17)).decode().rstrip('=')[:21]
url = f'https://firebaseinstallations.googleapis.com/v1/projects/{pid}/installations'
body = json.dumps({'fid': fid, 'appId': app_id, 'authVersion': 'FIS_v2', 'sdkVersion': 'a:18.0.0'}).encode()
req = urllib.request.Request(url, data=body, method='POST', headers={
    'Content-Type': 'application/json', 'x-goog-api-key': key,
    'X-Android-Package': 'com.rich.rich_app',
})
try:
    r = urllib.request.urlopen(req, timeout=15)
    print(f'✅ Firebase Installations 요청 성공 (HTTP {r.status}).')
    print('   → 구글 쪽 인증/API 설정은 정상입니다. 문제는 폰의 네트워크나 앱 쪽일 가능성이 큽니다.')
except urllib.error.HTTPError as e:
    raw = e.read().decode('utf-8', 'replace')
    try:
        err = json.loads(raw).get('error', {})
    except Exception:
        err = {}
    status = err.get('status', '')
    msg = (err.get('message') or '').replace('\n', ' ')[:300]
    print(f'❌ 구글이 거절했습니다: HTTP {e.code} {status}')
    print('   메시지:', msg)
    low = msg.lower()
    if 'has not been used' in low or 'disabled' in low or e.code == 403 and 'api' in low:
        print('   → 원인: 해당 프로젝트에서 "Firebase Installations API" 가 꺼져 있습니다.')
        print(f'     켜기: https://console.cloud.google.com/apis/library/firebaseinstallations.googleapis.com?project={pid}  → "사용"')
    elif 'api key' in low or 'api_key' in low or e.code == 400 and 'key' in low:
        print('   → 원인: API 키가 잘못됐거나 제한 설정이 맞지 않습니다. Cloud 콘솔 > 사용자 인증 정보 > Android 키의 제한을 확인하세요.')
    elif 'requests from this android client application' in low or 'blocked' in low:
        print('   → 원인: API 키에 앱 제한(패키지/SHA-1)이 걸려 있습니다. 패키지 com.rich.rich_app 과 SHA-1 이 맞는지, 또는 제한을 풀어 보세요.')
    sys.exit(1)
except Exception as e:
    print('❌ 구글 서버에 접속하지 못했습니다:', type(e).__name__, '— 이 Mac 의 인터넷/VPN 을 확인하세요.')
    sys.exit(1)
