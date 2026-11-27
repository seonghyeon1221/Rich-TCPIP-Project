import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import '../app_state.dart';
import 'api.dart';
import 'store.dart';

/// 실시간 알림 (WebSocket /ws).
///  - 로그인 + 그룹 가입이 끝나면 start(), 로그아웃하면 stop().
///  - 연결되면 첫 메시지로 액세스 토큰을 보내 인증한다 (토큰을 주소에 싣지 않음).
///  - 끊기면 점점 길게 기다리며 다시 연결하고, 토큰 만료로 끊기면 새 토큰으로 연결한다.
///  - 알림이 오면 events 로 내보내고 안 읽은 개수(unread)를 올린다.
/// 앱을 꺼 둔 동안의 알림은 OS 푸시(services/push.dart)로 알려 주고, 앱을 열면 /notifications 목록으로 확인할 수 있다.
class Realtime extends ChangeNotifier {
  Realtime._();
  static final Realtime i = Realtime._();

  final StreamController<Map<String, dynamic>> _events = StreamController<Map<String, dynamic>>.broadcast();
  Stream<Map<String, dynamic>> get events => _events.stream;

  /// 1:1 채팅 메시지 (상대가 보낸 것). { requestId, message:{...} }
  final StreamController<Map<String, dynamic>> _chat = StreamController<Map<String, dynamic>>.broadcast();
  Stream<Map<String, dynamic>> get chatEvents => _chat.stream;

  /// 내가 이 기기에서 그룹 안의 데이터를 바꿨을 때 (요청 수락/확인/시작/완료/취소, 차단 해제, 랭킹 숨기기, 이모티콘 변경 등).
  /// 내 행동에는 서버 알림이 오지 않으므로, 목록·홈·현황판·내 정보 화면이 이걸 듣고 바로 다시 불러온다.
  // sync: 보낸 쪽 화면이 아직 처리 중(busy)일 때 바로 전달돼서, 자기 신호에는 중복으로 다시 불러오지 않을 수 있다
  final StreamController<int?> _local = StreamController<int?>.broadcast(sync: true);
  Stream<int?> get localChanges => _local.stream;
  void requestChanged([int? requestId]) => _local.add(requestId);

  /// 내 계정 정보(포인트·이모티콘·프리미엄 등)를 이 기기에서 바꿨을 때. 앱 최상단이 듣고 내 정보(/me)를 다시 불러온다
  /// → 홈·내 정보의 포인트 같은 표시가 바로 바뀐다. (AppState 를 들고 있지 않은 위젯에서 쓰려고 둔 통로)
  final StreamController<void> _account = StreamController<void>.broadcast();
  Stream<void> get accountChanges => _account.stream;
  void accountChanged() => _account.add(null);

  int unread = 0;

  /// 읽지 않은 1:1 채팅 메시지 개수 (내 활동 탭 배지용). 서버가 센 값을 쓰고, 실시간 메시지가 오면 하나씩 올린다.
  int chatUnread = 0;

  /// 지금 화면에 열려 있는 채팅방의 요청 id (그 방의 새 메시지는 읽지 않음으로 세지 않는다)
  int? openChatRequestId;
  bool connected = false;

  bool _running = false;
  int _gen = 0; // 연결 시도마다 올려서, 오래된 연결의 콜백을 무시한다
  int _handledGen = -1; // 같은 연결의 끊김을 두 번 처리하지 않기 위한 표시
  int _attempt = 0;
  bool _needFreshToken = false;
  WebSocketChannel? _ch;
  StreamSubscription<dynamic>? _sub;
  Timer? _ping;
  Timer? _retry;

  void start() {
    if (_running) return;
    _running = true;
    _attempt = 0;
    _needFreshToken = false;
    refreshUnread();
    refreshChatUnread();
    _connect();
  }

  void stop() {
    _running = false;
    _gen++;
    _teardown();
    unread = 0;
    chatUnread = 0;
    openChatRequestId = null;
    connected = false;
    notifyListeners();
  }

  /// 앱이 다시 앞으로 왔을 때: 끊겨 있으면 바로 다시 연결하고 안 읽은 개수를 갱신
  void resume() {
    if (!_running) return;
    refreshUnread();
    refreshChatUnread();
    if (!connected && _ch == null) {
      _retry?.cancel();
      _attempt = 0;
      _connect();
    }
  }

  void setUnread(int n) {
    if (unread == n) return;
    unread = n;
    notifyListeners();
  }

  void setChatUnread(int n) {
    if (chatUnread == n) return;
    chatUnread = n;
    notifyListeners();
  }

  Future<void> refreshChatUnread() async {
    try {
      final res = await Api.i.call('GET', '/requests/chat-unread');
      final n = res['total'];
      if (_running && n is num) setChatUnread(n.toInt());
    } on ApiException {
      // 다음 기회에 다시 확인
    }
  }

  Future<void> refreshUnread() async {
    try {
      final res = await Api.i.call('GET', '/notifications', query: {'unreadOnly': 'true', 'limit': '1'});
      final n = res['unreadCount'];
      if (_running && n is num) setUnread(n.toInt());
    } on ApiException {
      // 다음 기회에 다시 확인
    }
  }

  Uri _wsUri() {
    final base = Uri.parse(Store.serverUrl.trim().replaceAll(RegExp(r'/+$'), ''));
    return base.replace(scheme: base.scheme == 'https' ? 'wss' : 'ws', path: '/ws', query: '');
  }

  void _teardown() {
    _ping?.cancel();
    _ping = null;
    _retry?.cancel();
    _retry = null;
    _sub?.cancel();
    _sub = null;
    final ch = _ch;
    _ch = null;
    if (ch != null) {
      try {
        ch.sink.close();
      } catch (_) {
        // 이미 닫힘
      }
    }
  }

  Future<void> _connect() async {
    if (!_running) return;
    final gen = ++_gen;
    _teardown();
    try {
      final token = await Api.i.accessToken(refresh: _needFreshToken);
      if (!_running || gen != _gen) return;
      _needFreshToken = false;

      final ch = WebSocketChannel.connect(_wsUri());
      _ch = ch;
      _sub = ch.stream.listen(
        (data) => _onMessage(gen, data),
        onDone: () => _onClosed(gen),
        onError: (Object _) => _onClosed(gen),
      );
      await ch.ready.timeout(const Duration(seconds: 10));
      if (!_running || gen != _gen) return;
      ch.sink.add(jsonEncode({'type': 'auth', 'token': token}));
    } on ApiException catch (e) {
      if (gen != _gen) return;
      // 로그인 정보가 무효하면 AppState 가 로그인 화면으로 보내고 stop() 이 불린다
      if (e.code == 'INVALID_REFRESH' || e.code == 'REFRESH_EXPIRED') return;
      _onClosed(gen);
    } catch (_) {
      _onClosed(gen);
    }
  }

  void _onMessage(int gen, Object? data) {
    if (gen != _gen || data is! String) return;
    Map<String, dynamic> msg;
    try {
      msg = asMap(jsonDecode(data));
    } catch (_) {
      return;
    }
    switch (msg['type']) {
      case 'ready':
        connected = true;
        _attempt = 0;
        _ping?.cancel();
        _ping = Timer.periodic(const Duration(seconds: 25), (_) {
          final ch = _ch;
          if (ch == null || gen != _gen) return;
          try {
            ch.sink.add(jsonEncode({'type': 'ping'}));
          } catch (_) {
            // 닫히는 중
          }
        });
        notifyListeners();
        refreshUnread(); // 끊겨 있던 동안 놓친 알림 개수 반영
        refreshChatUnread();
        break;
      case 'notification':
        final n = asMap(msg['notification']);
        if (n.isEmpty) return;
        unread += 1;
        notifyListeners();
        _events.add(n);
        break;
      case 'chat':
        if (msg['message'] is Map) {
          // 그 방을 보고 있지 않으면 읽지 않은 메시지로 센다
          if ((msg['requestId'] as num?)?.toInt() != openChatRequestId) {
            chatUnread += 1;
            notifyListeners();
          }
          _chat.add(msg);
        }
        break;
      default:
        break; // pong, error(곧 close 가 따라옴)
    }
  }

  void _onClosed(int gen) {
    if (gen != _gen || !_running || _handledGen == gen) return;
    _handledGen = gen;
    final code = _ch?.closeCode;
    final reason = _ch?.closeReason ?? '';
    _teardown();
    final wasConnected = connected;
    connected = false;
    if (wasConnected) notifyListeners();

    if (code == 4409) return; // 같은 기기의 다른 연결로 교체됨 → 다시 연결하지 않는다
    if (code == 4401) _needFreshToken = true; // 토큰 만료/무효 → 새 토큰으로
    if (reason == 'ACCOUNT_BANNED') return;

    // 네트워크/그룹 문제(4403)와 정지(ACCOUNT_SUSPENDED)는 천천히 다시 확인
    final slow = code == 4403 || reason == 'ACCOUNT_SUSPENDED';
    _attempt += 1;
    final secs = slow ? 30 : (1 << (_attempt < 5 ? _attempt : 5)); // 2,4,8,16,32초
    _retry = Timer(Duration(seconds: secs > 30 ? 30 : secs), _connect);
  }
}
