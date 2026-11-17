import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';

import 'store.dart';

class LatLng {
  const LatLng(this.lat, this.lng);

  final double lat;
  final double lng;
}

class LocationException implements Exception {
  LocationException(this.message);

  final String message;

  @override
  String toString() => message;
}

/// 현재 위치 (권한 요청 포함). 실패하면 사용자에게 보여줄 문구를 담은 LocationException 을 던진다.
class LocationService {
  LocationService._();

  /// "37.5665,126.9780" 형태를 읽는다 (범위를 벗어나거나 형식이 틀리면 null)
  static LatLng? parse(String? text) {
    if (text == null) return null;
    final parts = text.split(',');
    if (parts.length != 2) return null;
    final lat = double.tryParse(parts[0].trim());
    final lng = double.tryParse(parts[1].trim());
    if (lat == null || lng == null || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return LatLng(lat, lng);
  }

  /// 디버그 빌드에서 개발용 테스트 위치가 설정돼 있으면 그 값을, 아니면 실제 위치를 쓴다.
  static Future<LatLng> current() async {
    if (kDebugMode) {
      final fixed = parse(Store.devLocation);
      if (fixed != null) return fixed;
    }
    return currentReal();
  }

  /// 기기의 실제 위치 (테스트 위치 설정을 무시)
  static Future<LatLng> currentReal() async {
    final enabled = await Geolocator.isLocationServiceEnabled();
    if (!enabled) {
      throw LocationException('위치 서비스가 꺼져 있습니다. 설정에서 위치를 켜 주세요.');
    }
    var perm = await Geolocator.checkPermission();
    if (perm == LocationPermission.denied) {
      perm = await Geolocator.requestPermission();
    }
    if (perm == LocationPermission.denied) {
      throw LocationException('위치 권한이 필요합니다. 권한을 허용해 주세요.');
    }
    if (perm == LocationPermission.deniedForever) {
      throw LocationException('위치 권한이 꺼져 있습니다. 기기 설정 > 리치 에서 위치를 허용해 주세요.');
    }
    try {
      final pos = await Geolocator.getCurrentPosition().timeout(const Duration(seconds: 15));
      return LatLng(pos.latitude, pos.longitude);
    } on TimeoutException {
      throw LocationException('현재 위치를 가져오지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
  }

  /// 실패해도 예외 없이 null (거리 표시처럼 없어도 되는 곳에서 사용)
  static Future<LatLng?> tryCurrent() async {
    try {
      return await current();
    } catch (_) {
      return null;
    }
  }
}
