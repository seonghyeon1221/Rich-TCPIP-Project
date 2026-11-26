import 'package:flutter/foundation.dart';

/// 서버에 보내는 기기 이름 ("로그인된 기기" 목록에서 구분하는 용도). 기기 모델/식별 정보는 읽지 않고, 운영체제 종류만 쓴다.
String currentDeviceName() {
  if (kIsWeb) return '웹 브라우저';
  switch (defaultTargetPlatform) {
    case TargetPlatform.android:
      return 'Android 기기';
    case TargetPlatform.iOS:
      return 'iPhone';
    case TargetPlatform.macOS:
      return 'Mac';
    case TargetPlatform.windows:
      return 'Windows PC';
    case TargetPlatform.linux:
      return 'Linux PC';
    case TargetPlatform.fuchsia:
      return '기기';
  }
}
