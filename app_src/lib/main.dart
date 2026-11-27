import 'dart:async';

import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';

import 'app_state.dart';
import 'screens/chat_screen.dart';
import 'screens/consent_screen.dart';
import 'screens/error_screen.dart';
import 'screens/main_shell.dart';
import 'screens/request_detail_screen.dart';
import 'screens/welcome_screen.dart';
import 'services/accept_prompt.dart';
import 'services/nav.dart';
import 'services/push.dart';
import 'services/realtime.dart';
import 'services/store.dart';
import 'theme.dart';
import 'widgets/animated_emoji.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Store.init();
  ThemeController.load(); // 저장된 화면 모드(기기 설정 따라가기/라이트/다크)
  AppColors.dark = ThemeController.resolveDark();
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

/// 앱 전체: 라이트/다크 테마(기기 설정을 따라가거나 설정에서 직접 고름) + 넓은 화면에서 내용을 가운데에 모으기
class RichApp extends StatefulWidget {
  const RichApp({super.key});

  @override
  State<RichApp> createState() => _RichAppState();
}

class _RichAppState extends State<RichApp> with WidgetsBindingObserver {
  final ThemeData lightTheme = buildAppTheme(Palette.light);
  final ThemeData darkTheme = buildAppTheme(Palette.dark);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    ThemeController.mode.addListener(syncTheme);
  }

  @override
  void dispose() {
    ThemeController.mode.removeListener(syncTheme);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  /// 기기의 밝기가 바뀌었을 때 (설정이 "기기 설정 따라가기" 일 때만 실제로 달라진다)
  @override
  void didChangePlatformBrightness() => syncTheme();

  void syncTheme() {
    final dark = ThemeController.resolveDark();
    final changed = dark != AppColors.dark;
    AppColors.dark = dark;
    if (mounted) setState(() {});
    if (changed) rebuildAll();
  }

  /// AppColors 는 값이 바뀌어도 위젯이 스스로 알 수 없으므로, 모드가 바뀌면 화면 전체를 한 번 다시 그린다.
  void rebuildAll() {
    void visit(Element e) {
      e.markNeedsBuild();
      e.visitChildren(visit);
    }

    WidgetsBinding.instance.rootElement?.visitChildren(visit);
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: '리치',
      debugShowCheckedModeBanner: false,
      scrollBehavior: const AppScrollBehavior(),
      navigatorKey: navKey,
      scaffoldMessengerKey: messengerKey,
      theme: lightTheme,
      darkTheme: darkTheme,
      themeMode: ThemeController.mode.value,
      // 아주 넓은 창(크롬 전체 화면 등)에서는 내용을 가운데 최대 너비로 모은다.
      // 구조는 항상 같게 둔다 (창 크기를 바꿔도 화면 이동 기록이 사라지지 않게).
      builder: (context, child) {
        final content = child ?? const SizedBox.shrink();
        return ColoredBox(
          color: AppColors.bg,
          child: LayoutBuilder(
            builder: (context, c) {
              final w = c.maxWidth < kMaxContentWidth ? c.maxWidth : kMaxContentWidth;
              return Center(child: SizedBox(width: w, height: c.maxHeight, child: content));
            },
          ),
        );
      },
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
  StreamSubscription<Map<String, dynamic>>? chatSub;
  StreamSubscription<void>? accountSub;
  bool _wasReady = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    state.addListener(syncRealtime);
    notiSub = Realtime.i.events.listen(showBanner);
    chatSub = Realtime.i.chatEvents.listen(showChatBanner);
    accountSub = Realtime.i.accountChanges.listen((_) => state.loadMe()); // 팁 등으로 포인트가 바뀌면 바로 반영
    state.bootstrap();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    notiSub?.cancel();
    chatSub?.cancel();
    accountSub?.cancel();
    state.removeListener(syncRealtime);
    Realtime.i.stop();
    state.dispose();
    super.dispose();
  }

  /// 로그인 + 그룹 가입이 끝난 상태에서만 실시간 알림 연결을 유지한다
  void syncRealtime() {
    final ready = state.phase == Phase.ready;
    if (ready) {
      Realtime.i.start();
      Push.i.enable(); // 푸시 토큰 등록 (Firebase 설정이 없으면 아무 일도 안 함)
      if (!_wasReady) AcceptPrompt.check(); // 앱이 꺼져 있는 동안 도우미가 수락했다면 지금 묻는다 (준비 상태가 될 때 한 번)
    } else {
      Realtime.i.stop();
      Push.i.reset();
    }
    _wasReady = ready;
  }

  /// 다른 화면을 보고 있을 때 채팅 메시지가 오면 배너로 알려 준다 ("보기" 를 누르면 그 채팅방으로 이동). 그 채팅방을 보고 있으면 띄우지 않는다.
  void showChatBanner(Map<String, dynamic> e) {
    final messenger = messengerKey.currentState;
    if (messenger == null || state.phase != Phase.ready) return;
    final reqId = (e['requestId'] as num?)?.toInt();
    if (reqId == null || reqId == Realtime.i.openChatRequestId) return;
    final from = '${e['from'] ?? '상대'}';
    var body = '${asMap(e['message'])['body'] ?? ''}'.replaceAll('\n', ' ');
    if (body.length > 40) body = '${body.substring(0, 40)}…';
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(
        content: Text.rich(TextSpan(children: [
          ...nameSpans({'nickname': from, 'emoji': e['fromEmoji']}, emojiSize: 16), // 보낸 사람 + 프리미엄 움짤
          TextSpan(text: ': $body'),
        ])),
        duration: const Duration(seconds: 4),
        action: SnackBarAction(
          label: '보기',
          onPressed: () => navKey.currentState?.push(
            MaterialPageRoute<void>(builder: (_) => ChatScreen(requestId: reqId, peerName: from)),
          ),
        ),
      ));
  }

  /// 새 알림이 오면 화면 아래에 잠깐 배너를 띄운다 ("보기" 를 누르면 해당 요청으로 이동)
  void showBanner(Map<String, dynamic> n) {
    final messenger = messengerKey.currentState;
    if (messenger == null || state.phase != Phase.ready) return;
    // 도우미가 수락했다는 알림은 배너 대신 "수락할까요?" 팝업으로 보여 준다
    if (n['type'] == 'request_accepted') {
      AcceptPrompt.check();
      return;
    }
    final reqId = (n['requestId'] as num?)?.toInt();
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(
        // 새 요청 알림이면 올린 사람(닉네임 + 프리미엄 움짤)을 함께 보여 준다
        content: n['actor'] is Map
            ? Text.rich(TextSpan(children: [
                TextSpan(text: '${n['title'] ?? ''}  ·  '),
                ...nameSpans(asMap(n['actor']), emojiSize: 16),
                TextSpan(text: '\n${n['body'] ?? ''}'),
              ]))
            : Text('${n['title'] ?? ''}\n${n['body'] ?? ''}'),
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
      if (state.phase == Phase.ready) {
        AcceptPrompt.check();
        Push.i.enable(recheck: true); // 설정에서 알림 권한을 켠 경우를 반영
      }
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
          // 그룹 가입 전에도 메인 화면을 연다: '내 정보' 만 쓸 수 있고 나머지 탭은 잠긴다 (MainShell 이 처리)
          case Phase.needGroup:
          case Phase.ready:
            // 약관이 새 버전으로 바뀌었으면 다시 동의해야 계속 쓸 수 있다
            if (state.me['consentNeeded'] == true) return ConsentScreen(state: state);
            return MainShell(state: state);
          case Phase.error:
            return ErrorScreen(state: state);
        }
      },
    );
  }
}
