import 'dart:async';

import 'package:flutter/foundation.dart';

import 'services/api.dart';
import 'services/location.dart';
import 'services/push.dart';

enum Phase { loading, signedOut, needGroup, ready, error }

Map<String, dynamic> asMap(Object? v) => v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};

/// 앱 전체 상태: 로그인 여부 / 그룹 가입 여부 / 내 정보
class AppState extends ChangeNotifier {
  Phase phase = Phase.loading;
  String? message; // 오류/안내 문구 (error, signedOut 화면에 표시)
  Map<String, dynamic> user = {};
  Map<String, dynamic> network = {};
  Map<String, dynamic> me = {};

  bool _busy = false;

  /// Wi-Fi 가 바뀌어 다른(이미 가입한) 그룹으로 넘어갔을 때 그 그룹 이름. 화면이 듣고 안내를 띄운다.
  final ValueNotifier<String?> groupSwitched = ValueNotifier<String?>(null);

  /// 리치의 그룹은 Wi-Fi 하나에 하나. 앱이 켜져 있는 동안 이 간격으로 지금 연결된 네트워크를 다시 확인한다.
  static const Duration networkCheckInterval = Duration(seconds: 20);
  Timer? _netTimer;

  /// 지금 Wi-Fi 의 그룹에 가입돼 있는지. 가입 전에는 '내 정보'만 쓸 수 있고 나머지 기능은 잠긴다.
  bool get isMember => network['state'] == 'member';

  /// "그룹에 가입하시겠습니까?" 창을 이번 실행에서 이미 보여 줬는지 (나중에를 누르면 다시 묻지 않는다)
  bool joinPromptShown = false;

  /// 사용자가 직접 그룹에서 나왔는지 (나온 직후에는 "가입하시겠습니까?" 를 다시 묻지 않는다)
  bool justLeft = false;

  /// 지금 연결된 Wi-Fi 그룹 (member 일 때만 값이 있다)
  Map<String, dynamic> get group => asMap(network['group']);
  int? get groupId => (group['id'] as num?)?.toInt();

  void _startNetworkWatch() {
    _netTimer ??= Timer.periodic(networkCheckInterval, (_) => recheckNetwork());
  }

  void _stopNetworkWatch() {
    _netTimer?.cancel();
    _netTimer = null;
  }

  void _set(Phase p, {String? msg}) {
    phase = p;
    message = msg;
    notifyListeners();
  }

  /// 앱을 켤 때: 저장된 로그인 정보가 있으면 자동 로그인
  Future<void> bootstrap() async {
    if (_busy) return;
    _busy = true;
    try {
      if (!Api.i.hasSession) {
        _set(Phase.signedOut);
        return;
      }
      _set(Phase.loading);
      final data = await Api.i.login();
      _adoptLogin(data);
    } on ApiException catch (e) {
      _handleError(e);
    } finally {
      _busy = false;
    }
  }

  void _adoptLogin(Map<String, dynamic> data) {
    user = asMap(data['user']);
    network = asMap(data['network']);
    _applyNetwork();
  }

  void _applyNetwork({int? previousGroupId}) {
    _startNetworkWatch();
    if (network['state'] == 'member') {
      final now = groupId;
      if (previousGroupId != null && now != null && now != previousGroupId) {
        groupSwitched.value = '${group['name'] ?? ''}';
      }
      _set(Phase.ready);
      loadMe();
    } else {
      // 가입 전: 화면은 열어 주고(내 정보), 나머지 기능은 잠근다
      _set(Phase.needGroup);
      loadMe();
    }
  }

  void _handleError(ApiException e) {
    if (e.code != 'NETWORK_UNKNOWN') _stopNetworkWatch();
    if (e.code == 'INVALID_REFRESH' || e.code == 'REFRESH_EXPIRED') {
      _set(Phase.signedOut, msg: e.message);
    } else {
      // 서버 꺼짐 / Wi-Fi 아님 / 계정 정지 등 → 안내 화면 (다시 시도 가능)
      _set(Phase.error, msg: e.message);
    }
  }

  /// 계정 복구(recover) 직후: 토큰을 보관하고 응답에 들어 있는 현재 Wi-Fi 의 그룹 상태로 바로 진행
  Future<void> completeRecovery(Map<String, dynamic> recoverResponse) async {
    await Api.i.adopt(recoverResponse);
    _adoptLogin(recoverResponse);
  }

  /// 가입(register) 직후: 토큰을 보관하고 현재 Wi-Fi 의 그룹 상태를 확인
  Future<void> completeRegistration(Map<String, dynamic> registerResponse) async {
    await Api.i.adopt(registerResponse);
    user = asMap(registerResponse['user']);
    try {
      network = await Api.i.call('POST', '/groups/check');
      _applyNetwork();
    } on ApiException catch (e) {
      _handleError(e);
    }
  }

  /// "그룹에 가입하시겠습니까?" → 예
  /// 그룹 이름은 서버가 자동으로 정한다. 새 그룹을 만드는 경우에만 위치(동네 수준 이름 생성용, 저장되지 않음)를 보낸다.
  Future<void> joinGroup() async {
    final body = <String, dynamic>{};
    if (network['state'] == 'no_group') {
      final loc = await LocationService.tryCurrent();
      if (loc != null) {
        body['lat'] = loc.lat;
        body['lng'] = loc.lng;
      }
    }
    final res = await Api.i.call('POST', '/groups/join', body: body);
    network = {'state': 'member', 'group': res['group']};
    _applyNetwork();
    unawaited(recheckNetwork()); // 가입 응답에는 '지금 접속 중' 인원이 없어서 한 번 더 확인해 채운다
  }

  /// 지금 Wi-Fi 의 그룹에서 나가기. 계정 정보(닉네임·포인트·등급·기프티콘)는 그대로다.
  /// 진행 중인 도움이 있으면 서버가 거절한다 (ApiException). 반환: 자동 취소된 내 대기 요청 수
  Future<int> leaveGroup() async {
    final res = await Api.i.call('POST', '/groups/leave');
    justLeft = true;
    joinPromptShown = true;
    network = asMap(res['network']);
    _applyNetwork();
    return (res['cancelledRequests'] as num?)?.toInt() ?? 0;
  }

  /// 내가 보는 그룹 이름 바꾸기 (null 이면 기본 이름으로). 서버가 나에게만 적용한다.
  Future<void> setGroupAlias(String? name) async {
    final res = await Api.i.call('PUT', '/groups/alias', body: {'name': name});
    network = {...network, 'group': res['group']};
    notifyListeners();
  }

  Future<void> loadMe() async {
    try {
      me = await Api.i.call('GET', '/me');
      notifyListeners();
    } on ApiException catch (e) {
      if (e.status == 401 || e.status == 403) _handleError(e);
    }
  }

  /// 지금 연결된 네트워크의 그룹 상태를 다시 확인 (앱으로 돌아올 때 + 켜져 있는 동안 주기적으로).
  ///  - 같은 그룹이면 접속 중 인원만 갱신
  ///  - 이미 가입한 다른 Wi-Fi 그룹이면 그 그룹으로 전환 (groupSwitched 로 알림)
  ///  - 처음 보는 Wi-Fi 면 가입/생성 화면으로
  ///  - Wi-Fi 가 아니면(서버와 다른 네트워크) 안내 화면으로, 다시 연결되면 자동으로 돌아온다
  Future<void> recheckNetwork() async {
    if (_busy || (phase != Phase.ready && phase != Phase.needGroup && !(phase == Phase.error && _netTimer != null))) return;
    _busy = true;
    final before = groupId;
    final beforeState = network['state'];
    try {
      final next = await Api.i.call('POST', '/groups/check');
      final sameGroup = next['state'] == 'member' && beforeState == 'member' && (asMap(next['group'])['id'] as num?)?.toInt() == before;
      network = next;
      if (sameGroup && phase == Phase.ready) {
        notifyListeners(); // 접속 중 인원 등만 바뀜 (화면 전환 없음)
      } else {
        _applyNetwork(previousGroupId: before);
      }
    } on ApiException catch (e) {
      if (e.status == 401 || e.status == 403) _handleError(e);
    } finally {
      _busy = false;
    }
  }

  /// 탈퇴 직후: 서버가 이미 이 기기의 로그인을 지웠으므로 서버 호출 없이 이 기기의 로그인 정보만 지운다
  Future<void> forgetSession() async {
    Push.i.reset();
    await Api.i.clear();
    _stopNetworkWatch();
    user = {};
    network = {};
    me = {};
    _set(Phase.signedOut);
  }

  Future<void> logout() async {
    await Push.i.disable(); // 이 기기로 푸시가 더 오지 않게 (로그아웃 전에 서버에 알려야 해서 먼저)
    await Api.i.logout();
    _stopNetworkWatch();
    user = {};
    network = {};
    me = {};
    _set(Phase.signedOut);
  }
}
