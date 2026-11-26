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
  static String get defaultServerUrl =>
      (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) ? 'http://10.0.2.2:3000' : 'http://127.0.0.1:3000';

  static Future<void> init() async {
    _p = await SharedPreferences.getInstance();
  }

  static String get serverUrl => _p.getString('serverUrl') ?? defaultServerUrl;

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
