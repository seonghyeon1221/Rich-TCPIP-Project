import 'package:flutter/material.dart';

/// 화면 어디서든 알림 배너를 띄우고 상세 화면으로 이동할 수 있게 하는 전역 키
final GlobalKey<NavigatorState> navKey = GlobalKey<NavigatorState>();
final GlobalKey<ScaffoldMessengerState> messengerKey = GlobalKey<ScaffoldMessengerState>();
