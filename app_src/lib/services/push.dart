import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../screens/chat_screen.dart';
import '../screens/request_detail_screen.dart';
import 'accept_prompt.dart';
import 'api.dart';
import 'nav.dart';

/// 푸시 알림 (FCM). 앱이 꺼져 있거나 백그라운드일 때 OS 알림으로 알려 준다.
///  - 로그인 + 그룹 가입이 끝나면 enable(), 로그아웃 직전에 disable().
///  - Firebase 설정(google-services.json 등)이 없으면 조용히 꺼진다 — 앱 안 실시간 알림(WebSocket)은 그대로 동작.
///  - 웹(크롬)과 데스크톱에서는 쓰지 않는다.
///  - 알림 내용은 서버가 "고정 문구 + 번호"만 보낸다. 알림을 누르면 번호로 서버에서 자세한 내용을 받아 해당 화면을 연다.
///  - 앞에 떠 있을 때는 OS 가 알림을 띄우지 않고, 기존처럼 앱 안 배너가 보여 준다.
class Push {
  Push._();
  static final Push i = Push._();

  /// 설정 화면에 보여 주는 푸시 상태 (왜 안 오는지 바로 알 수 있게). 비밀 값은 담지 않는다.
  final ValueNotifier<String> status = ValueNotifier<String>('확인 전 (로그인하면 자동으로 확인해요)');

  DateTime? _failedAt; // 마지막 실패 시각 — 실패 직후에는 자동으로 다시 시도하지 않는다 (문구가 계속 "확인 중"으로 되돌아가는 것 방지)

  bool _initTried = false;
  bool _available = false;
  bool _busy = false;
  bool _listening = false;
  bool _initialChecked = false;
  String? _registered; // 서버에 등록해 둔 토큰
  StreamSubscription<String>? _refreshSub;
  StreamSubscription<RemoteMessage>? _openSub;

  bool get supported =>
      !kIsWeb && (defaultTargetPlatform == TargetPlatform.android || defaultTargetPlatform == TargetPlatform.iOS);

  Future<bool> _ensureInit() async {
    if (_initTried) return _available;
    _initTried = true;
    if (!supported) {
      status.value = '이 기기(웹/데스크톱)에서는 푸시를 쓰지 않아요';
      return false;
    }
    try {
      status.value = '확인 중… (1/3 Firebase 준비)';
      await Firebase.initializeApp().timeout(const Duration(seconds: 15));
      _available = true;
    } catch (e) {
      // google-services.json / GoogleService-Info.plist 가 없는 개발 환경 — 푸시만 끈다
      debugPrint('[push] Firebase 설정이 없어 푸시를 쓰지 않습니다. ($e)');
      status.value = '꺼짐: 이 앱에 Firebase 설정이 없어요 (google-services.json 을 넣고 다시 빌드)';
      _available = false;
    }
    return _available;
  }

  /// 알림 권한을 확인하고, 토큰을 서버에 등록한다. 여러 번 불려도 안전하다 (바뀐 게 없으면 서버 호출 없음).
  /// recheck=true 이면 이미 등록돼 있어도 알림 권한을 다시 확인한다 (앱이 다시 앞으로 왔을 때)
  Future<void> enable({bool recheck = false}) async {
    if (_busy || (_registered != null && !recheck)) return;
    final f = _failedAt;
    if (!recheck && f != null && DateTime.now().difference(f) < const Duration(minutes: 3)) return;
    _busy = true;
    _failedAt = null;
    try {
      status.value = '확인 중…';
      if (!await _ensureInit()) return;
      final m = FirebaseMessaging.instance;
      status.value = '확인 중… (2/3 알림 권한 — 팝업이 뜨면 "허용"을 눌러 주세요)';
      final settings = await m.requestPermission().timeout(const Duration(seconds: 60));
      if (settings.authorizationStatus == AuthorizationStatus.denied) {
        // 사용자가 거부 — 앱 안 알림만
        status.value = '꺼짐: 알림 권한이 꺼져 있어요 (기기 설정 > 앱 > 리치 > 알림 켜기)';
        _failedAt = DateTime.now();
        return;
      }
      // iOS 전용 설정이라 안드로이드에서는 아무 일도 안 한다 (기다리지 않는다)
      m.setForegroundNotificationPresentationOptions(alert: false, badge: false, sound: false).catchError((Object _) {});

      status.value = '확인 중… (3/3 푸시 토큰 받는 중)';
      final token = await m.getToken().timeout(const Duration(seconds: 25));
      if (token == null) {
        status.value = '꺼짐: 기기에서 푸시 토큰을 받지 못했어요 (인터넷, 구글 Play 서비스 확인)';
        _failedAt = DateTime.now();
      } else {
        await _send(token, force: recheck);
      }

      if (!_listening) {
        _listening = true;
        _refreshSub = m.onTokenRefresh.listen(_send, onError: (Object _) {});
        _openSub = FirebaseMessaging.onMessageOpenedApp.listen(_open);
      }
      if (!_initialChecked) {
        _initialChecked = true;
        final first = await m.getInitialMessage(); // 꺼져 있던 앱을 알림으로 연 경우
        if (first != null) _open(first);
      }
    } on TimeoutException {
      debugPrint('[push] 시간 초과');
      _failedAt = DateTime.now();
      final s = status.value;
      status.value = s.contains('3/3')
          ? '꺼짐: 푸시 토큰을 받는 데 시간이 너무 걸려요. 에뮬레이터에 구글 Play 서비스가 없거나 인터넷/시간 설정 문제일 수 있어요 (Play 스토어 아이콘이 있는 에뮬레이터인지 확인)'
          : s.contains('2/3')
              ? '꺼짐: 알림 권한 팝업에 응답이 없었어요. "다시 확인"을 눌러 주세요'
              : '꺼짐: 시간 초과 — "다시 확인"을 눌러 주세요';
    } catch (e) {
      debugPrint('[push] 등록 실패: $e');
      _failedAt = DateTime.now();
      final msg = '$e'.replaceAll(RegExp(r'\s+'), ' ');
      status.value = '오류: ${e.runtimeType} ${msg.length > 90 ? msg.substring(0, 90) : msg}';
    } finally {
      _busy = false;
    }
  }

  Future<void> _send(String token, {bool force = false}) async {
    if (!force && token == _registered) return;
    try {
      await Api.i.call('PUT', '/me/push-token', body: {
        'token': token,
        'platform': defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android',
      });
      _registered = token;
      status.value = '켜짐: 이 기기로 푸시가 와요';
    } on ApiException catch (e) {
      // 3분 뒤 또는 "다시 확인"을 누르면 다시 등록
      _failedAt = DateTime.now();
      status.value = '서버에 등록하지 못했어요: ${e.code} (${e.status})';
    }
  }

  /// 로그인 상태가 풀렸을 때(세션 만료 등): 다음 로그인 때 새 계정으로 다시 등록하도록 기억을 지운다
  void reset() {
    _registered = null;
    _failedAt = null;
    status.value = '확인 전 (로그인하면 자동으로 확인해요)';
  }

  /// 로그아웃 직전에 부른다: 서버에서 이 기기의 토큰을 지우고, 기기에서도 토큰을 폐기해 이전 계정 알림이 오지 않게 한다.
  Future<void> disable() async {
    _registered = null;
    status.value = '확인 전 (로그인하면 자동으로 확인해요)';
    if (!_available) return;
    try {
      await Api.i.call('DELETE', '/me/push-token');
    } catch (_) {
      // 서버에 닿지 않아도 계속 진행 (서버는 로그아웃된 기기에는 어차피 보내지 않는다)
    }
    try {
      await FirebaseMessaging.instance.deleteToken();
    } catch (_) {
      // 이미 없음
    }
  }

  /// 알림을 눌렀을 때: 종류에 맞는 화면으로 이동
  void _open(RemoteMessage msg) {
    final d = msg.data;
    final kind = '${d['kind'] ?? ''}';
    final reqId = int.tryParse('${d['requestId'] ?? ''}');
    final nav = navKey.currentState;
    if (nav == null) return;
    if (kind == 'chat' && reqId != null) {
      nav.push(MaterialPageRoute<void>(builder: (_) => ChatScreen(requestId: reqId, peerName: '${d['sender'] ?? ''}')));
    } else if (kind == 'notification' && d['type'] == 'request_accepted') {
      AcceptPrompt.check(); // "수락할까요?" 팝업으로 이어진다
    } else if (kind == 'notification' && reqId != null) {
      nav.push(MaterialPageRoute<void>(builder: (_) => RequestDetailScreen(requestId: reqId)));
    }
  }

  void dispose() {
    _refreshSub?.cancel();
    _openSub?.cancel();
  }
}
