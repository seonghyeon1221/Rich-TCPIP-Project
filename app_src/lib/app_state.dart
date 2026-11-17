import 'package:flutter/foundation.dart';

import 'services/api.dart';
import 'services/location.dart';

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

  void _applyNetwork() {
    if (network['state'] == 'member') {
      _set(Phase.ready);
      loadMe();
    } else {
      _set(Phase.needGroup);
    }
  }

  void _handleError(ApiException e) {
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

  /// 앱으로 돌아왔을 때(Wi-Fi 가 바뀌었을 수 있음) 현재 네트워크의 그룹 상태를 다시 확인
  Future<void> recheckNetwork() async {
    if (_busy || (phase != Phase.ready && phase != Phase.needGroup)) return;
    _busy = true;
    try {
      network = await Api.i.call('POST', '/groups/check');
      _applyNetwork();
    } on ApiException catch (e) {
      if (e.status == 401 || e.status == 403) _handleError(e);
    } finally {
      _busy = false;
    }
  }

  Future<void> logout() async {
    await Api.i.logout();
    user = {};
    network = {};
    me = {};
    _set(Phase.signedOut);
  }
}
