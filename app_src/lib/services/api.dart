import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;

import 'store.dart';

/// 서버가 돌려주는 표준 에러 { error: { code, message, ... } } 또는 네트워크 오류(status 0)
class ApiException implements Exception {
  ApiException(this.status, this.code, this.message, [this.extra = const {}]);

  final int status;
  final String code;
  final String message;
  final Map<String, dynamic> extra;

  bool get isNetwork => status == 0;

  @override
  String toString() => message;
}

/// 서버 통신 + 자동 로그인(리프레시 토큰) 처리.
///  - 액세스 토큰이 없거나 만료(TOKEN_EXPIRED)되면 /auth/login 으로 자동 갱신 후 다시 시도한다.
///  - 리프레시 토큰은 로그인할 때마다 서버가 교체(rotation)하므로, 동시에 두 번 로그인하지 않게 한 번에 하나만 보낸다.
class Api {
  Api._();
  static final Api i = Api._();

  final http.Client _client = http.Client();
  String? _access;
  Future<Map<String, dynamic>>? _loginFuture;

  bool get hasSession => Store.refreshToken != null;

  Uri _uri(String path, [Map<String, String>? query]) {
    final base = Store.serverUrl.trim().replaceAll(RegExp(r'/+$'), '');
    final uri = Uri.parse('$base$path');
    return query == null ? uri : uri.replace(queryParameters: query);
  }

  Future<Map<String, dynamic>> _send(
    String method,
    String path, {
    Object? body,
    Map<String, String>? query,
    String? token,
    List<int>? bytes,
    String? contentType,
  }) async {
    http.Response res;
    try {
      final req = http.Request(method, _uri(path, query));
      req.headers['Accept'] = 'application/json';
      if (token != null) req.headers['Authorization'] = 'Bearer $token';
      if (bytes != null) {
        // 파일 그대로 보내기 (프로필 사진 등)
        req.headers['Content-Type'] = contentType ?? 'application/octet-stream';
        req.bodyBytes = bytes;
      } else if (body != null) {
        req.headers['Content-Type'] = 'application/json';
        req.body = jsonEncode(body);
      }
      final streamed = await _client.send(req).timeout(const Duration(seconds: 12));
      res = await http.Response.fromStream(streamed).timeout(const Duration(seconds: 12));
    } on TimeoutException {
      throw ApiException(0, 'NETWORK', '서버 응답이 없습니다. 서버가 켜져 있는지, 같은 Wi-Fi 인지 확인하세요.');
    } on SocketException {
      throw ApiException(0, 'NETWORK', '서버에 연결할 수 없습니다. 서버 주소와 Wi-Fi 연결을 확인하세요.');
    } on http.ClientException {
      throw ApiException(0, 'NETWORK', '서버에 연결할 수 없습니다. 서버 주소와 Wi-Fi 연결을 확인하세요.');
    } on FormatException {
      throw ApiException(0, 'BAD_URL', '서버 주소 형식이 올바르지 않습니다.');
    } on ArgumentError {
      throw ApiException(0, 'BAD_URL', '서버 주소 형식이 올바르지 않습니다.');
    }

    Map<String, dynamic> data = {};
    if (res.bodyBytes.isNotEmpty) {
      try {
        final decoded = jsonDecode(utf8.decode(res.bodyBytes));
        if (decoded is Map<String, dynamic>) data = decoded;
      } catch (_) {
        // 본문이 JSON 이 아니면 빈 값으로 둔다
      }
    }

    if (res.statusCode >= 200 && res.statusCode < 300) return data;

    final err = data['error'];
    if (err is Map) {
      final m = Map<String, dynamic>.from(err);
      final code = (m.remove('code') ?? 'UNKNOWN').toString();
      final message = (m.remove('message') ?? '요청을 처리하지 못했습니다.').toString();
      throw ApiException(res.statusCode, code, message, m);
    }
    throw ApiException(res.statusCode, 'HTTP_${res.statusCode}', '요청을 처리하지 못했습니다. (${res.statusCode})');
  }

  /// 로그인이 필요 없는 호출 (본인인증, 가입, 헬스체크)
  Future<Map<String, dynamic>> open(String method, String path, {Object? body}) =>
      _send(method, path, body: body);

  /// 로그인이 필요한 호출. 필요하면 자동으로 로그인/토큰 갱신을 한다.
  Future<Map<String, dynamic>> call(
    String method,
    String path, {
    Object? body,
    Map<String, String>? query,
  }) async {
    if (_access == null) await login();
    try {
      return await _send(method, path, body: body, query: query, token: _access);
    } on ApiException catch (e) {
      if (e.status == 401 && e.code == 'TOKEN_EXPIRED') {
        await login();
        return _send(method, path, body: body, query: query, token: _access);
      }
      rethrow;
    }
  }

  /// 파일 올리기 (로그인 필요). 예: 프로필 사진 — PUT /me/avatar 에 사진 바이트를 그대로 보낸다
  Future<Map<String, dynamic>> upload(String method, String path, List<int> bytes, {String contentType = 'application/octet-stream'}) async {
    if (_access == null) await login();
    try {
      return await _send(method, path, token: _access, bytes: bytes, contentType: contentType);
    } on ApiException catch (e) {
      if (e.status == 401 && e.code == 'TOKEN_EXPIRED') {
        await login();
        return _send(method, path, token: _access, bytes: bytes, contentType: contentType);
      }
      rethrow;
    }
  }

  /// 실시간 연결(WebSocket)용 액세스 토큰. refresh=true 이면 새로 로그인해서 받는다.
  Future<String> accessToken({bool refresh = false}) async {
    if (_access == null || refresh) await login();
    final t = _access;
    if (t == null) throw ApiException(401, 'INVALID_REFRESH', '로그인이 필요합니다.');
    return t;
  }

  /// 저장된 리프레시 토큰으로 (자동) 로그인. 응답에는 현재 Wi-Fi 의 그룹 상태(network)가 들어 있다.
  Future<Map<String, dynamic>> login() {
    return _loginFuture ??= _doLogin().whenComplete(() {
      _loginFuture = null;
    });
  }

  Future<Map<String, dynamic>> _doLogin() async {
    final rt = Store.refreshToken;
    if (rt == null) throw ApiException(401, 'INVALID_REFRESH', '로그인이 필요합니다.');
    try {
      final data = await _send('POST', '/auth/login', body: {
        'deviceUuid': Store.deviceUuid,
        'refreshToken': rt,
      });
      await adopt(data);
      return data;
    } on ApiException catch (e) {
      if (e.code == 'INVALID_REFRESH' || e.code == 'REFRESH_EXPIRED') {
        await clear(); // 더는 쓸 수 없는 로그인 정보 → 다시 본인인증
      }
      rethrow;
    }
  }

  /// 가입/로그인 응답의 토큰을 보관한다.
  Future<void> adopt(Map<String, dynamic> data) async {
    _access = data['accessToken'] as String;
    await Store.setRefreshToken(data['refreshToken'] as String);
  }

  Future<void> clear() async {
    _access = null;
    await Store.setRefreshToken(null);
  }

  /// 로그아웃: 서버에서 이 기기의 자동 로그인을 해제하고(실패해도) 내 기기에서는 지운다.
  Future<void> logout() async {
    try {
      if (_access != null) {
        await _send('POST', '/auth/logout', token: _access);
      }
    } catch (_) {
      // 서버에 닿지 않아도 이 기기에서는 로그아웃한다
    }
    await clear();
  }
}
