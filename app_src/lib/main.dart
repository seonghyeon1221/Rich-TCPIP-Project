import 'dart:async';

import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';

import 'app_state.dart';
import 'screens/error_screen.dart';
import 'screens/group_screen.dart';
import 'screens/main_shell.dart';
import 'screens/request_detail_screen.dart';
import 'screens/welcome_screen.dart';
import 'services/nav.dart';
import 'services/realtime.dart';
import 'services/store.dart';
import 'theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Store.init();
  runApp(const RichApp());
}

/// 크롬(웹)·데스크톱에서도 마우스/트랙패드 드래그로 스크롤·당겨서 새로고침이 되게 한다.
class AppScrollBehavior extends MaterialScrollBehavior {
  const AppScrollBehavior();

  @override
  Set<PointerDeviceKind> get dragDevices => {
        PointerDeviceKind.touch,
        PointerDeviceKind.mouse,
        PointerDeviceKind.trackpad,
        PointerDeviceKind.stylus,
      };
}

class RichApp extends StatelessWidget {
  const RichApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: '리치',
      debugShowCheckedModeBanner: false,
      scrollBehavior: const AppScrollBehavior(),
      navigatorKey: navKey,
      scaffoldMessengerKey: messengerKey,
      theme: buildAppTheme(),
      home: const RootGate(),
    );
  }
}

/// 상태에 따라 화면을 고른다: 로딩 → (로그인 전 | 그룹 가입 | 홈 | 오류)
class RootGate extends StatefulWidget {
  const RootGate({super.key});

  @override
  State<RootGate> createState() => _RootGateState();
}

class _RootGateState extends State<RootGate> with WidgetsBindingObserver {
  final AppState state = AppState();
  StreamSubscription<Map<String, dynamic>>? notiSub;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    state.addListener(syncRealtime);
    notiSub = Realtime.i.events.listen(showBanner);
    state.bootstrap();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    notiSub?.cancel();
    state.removeListener(syncRealtime);
    Realtime.i.stop();
    state.dispose();
    super.dispose();
  }

  /// 로그인 + 그룹 가입이 끝난 상태에서만 실시간 알림 연결을 유지한다
  void syncRealtime() {
    if (state.phase == Phase.ready) {
      Realtime.i.start();
    } else {
      Realtime.i.stop();
    }
  }

  /// 새 알림이 오면 화면 아래에 잠깐 배너를 띄운다 ("보기" 를 누르면 해당 요청으로 이동)
  void showBanner(Map<String, dynamic> n) {
    final messenger = messengerKey.currentState;
    if (messenger == null || state.phase != Phase.ready) return;
    final reqId = (n['requestId'] as num?)?.toInt();
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(
        content: Text('${n['title'] ?? ''}\n${n['body'] ?? ''}'),
        duration: const Duration(seconds: 5),
        action: reqId == null
            ? null
            : SnackBarAction(
                label: '보기',
                onPressed: () => navKey.currentState?.push(
                  MaterialPageRoute<void>(builder: (_) => RequestDetailScreen(requestId: reqId)),
                ),
              ),
      ));
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.resumed) {
      state.recheckNetwork();
      Realtime.i.resume();
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: state,
      builder: (context, _) {
        switch (state.phase) {
          case Phase.loading:
            return const Scaffold(body: Center(child: CircularProgressIndicator()));
          case Phase.signedOut:
            return WelcomeScreen(state: state);
          case Phase.needGroup:
            return GroupScreen(state: state);
          case Phase.ready:
            return MainShell(state: state);
          case Phase.error:
            return ErrorScreen(state: state);
        }
      },
    );
  }
}
