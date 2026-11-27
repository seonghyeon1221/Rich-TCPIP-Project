import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// 기기에 저장하는 값: 서버 주소, 기기 id, 자동 로그인용 리프레시 토큰.
/// (액세스 토큰은 15분짜리라 메모리에만 둔다.)
class Store {
  Store._();

  static late SharedPreferences _p;

  /// iOS 시뮬레이터/크롬은 Mac 과 네트워크를 공유하므로 127.0.0.1 로 Mac 의 서버에 접속된다.
  /// 안드로이드 에뮬레이터에서 127.0.0.1 은 에뮬레이터 자신이라서, Mac(호스트)을 가리키는 10.0.2.2 를 쓴다.
  /// 실제 폰은 서버 PC 의 같은 Wi-Fi IP (예: http://192.168.0.10:3000) 로 바꿔야 한다.
  /// 웹: 서버가 내준 페이지(https://서버IP:3443 등)로 열렸으면 그 주소가 곧 서버 주소다 → 아무것도 입력하지 않고 바로 쓴다.
  ///     개발용 `flutter run -d chrome`(localhost 의 다른 포트)일 때만 127.0.0.1:3000 을 쓴다.
  static String get defaultServerUrl {
    if (kIsWeb) {
      final b = Uri.base;
      final local = b.host == 'localhost' || b.host == '127.0.0.1';
      final servedByServer = b.port == 3000 || b.port == 3443 || !local;
      return servedByServer ? b.origin : 'http://127.0.0.1:3000';
    }
    return defaultTargetPlatform == TargetPlatform.android ? 'http://10.0.2.2:3000' : 'http://127.0.0.1:3000';
  }

  static Future<void> init() async {
    _p = await SharedPreferences.getInstance();
  }

  /// 웹에서 서버가 내준 페이지로 열린 경우 — 서버 주소가 정해져 있으므로 "서버 주소 설정"을 보여 주지 않는다
  static bool get serverFixed => kIsWeb && defaultServerUrl != 'http://127.0.0.1:3000';

  /// 웹에서 서버가 내준 페이지로 열렸으면 저장된 값보다 페이지 주소를 우선한다 (서버 IP 가 바뀌어도 그 주소로 열면 그대로 동작)
  static String get serverUrl {
    if (serverFixed) return defaultServerUrl;
    return _p.getString('serverUrl') ?? defaultServerUrl;
  }

  static Future<void> setServerUrl(String v) async {
    await _p.setString('serverUrl', v);
  }

  /// 앱을 설치한 기기를 구분하는 무작위 id (서버 규칙: 영문/숫자/- 16~64자). 처음 한 번만 만든다.
  static String get deviceUuid {
    var v = _p.getString('deviceUuid');
    if (v == null) {
      final r = Random.secure();
      v = List.generate(32, (_) => r.nextInt(16).toRadixString(16)).join();
      _p.setString('deviceUuid', v);
    }
    return v;
  }

  /// 개발용 테스트 위치 ("위도,경도"). 디버그 빌드에서만 쓰인다. 시뮬레이터/크롬 두 대를 같은 위치로 맞출 때 사용.
  static String? get devLocation => _p.getString('devLocation');

  static Future<void> setDevLocation(String? v) async {
    if (v == null || v.isEmpty) {
      await _p.remove('devLocation');
    } else {
      await _p.setString('devLocation', v);
    }
  }

  /// 화면 모드: 'system'(기기 설정 따라가기, 기본) | 'light' | 'dark'
  static String get themeMode => _p.getString('themeMode') ?? 'system';

  static Future<void> setThemeMode(String v) async {
    await _p.setString('themeMode', v);
  }

  static String? get refreshToken => _p.getString('refreshToken');

  static Future<void> setRefreshToken(String? v) async {
    if (v == null) {
      await _p.remove('refreshToken');
    } else {
      await _p.setString('refreshToken', v);
    }
  }
}
