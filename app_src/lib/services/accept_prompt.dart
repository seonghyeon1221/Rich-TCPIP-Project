import 'package:flutter/material.dart';

import '../app_state.dart';
import '../screens/chat_screen.dart';
import '../widgets/stat_widgets.dart';
import 'api.dart';
import 'nav.dart';
import 'realtime.dart';

/// 도우미가 내 요청을 수락하면 "OO님이 요청을 수락했습니다. 수락할까요?" 팝업을 띄운다.
///  - 수락 → 서버에 확인(confirm) → 1:1 채팅 화면으로 이동
///  - 거절 → 서버에 거절(reject) → 요청은 다시 다른 도우미를 기다린다
///  - 앱이 꺼져 있었거나 알림을 놓쳤어도, 앱이 켜질 때/돌아올 때 서버에서 "확인 대기 중" 요청을 찾아 다시 묻는다.
class AcceptPrompt {
  AcceptPrompt._();

  static bool _running = false;

  /// 확인 대기 중인 내 요청이 있으면 하나씩 묻는다. 이미 묻는 중이면 무시.
  static Future<void> check() async {
    if (_running) return;
    _running = true;
    try {
      // 한 번에 여러 건이 쌓여 있어도 차례로 처리 (최대 5건까지 연속으로)
      for (var i = 0; i < 5; i++) {
        final pending = await _findPending();
        if (pending == null) break;
        final handled = await _ask(pending);
        if (!handled) break;
      }
    } on ApiException {
      // 오프라인 등 — 다음 기회에 다시 확인
    } finally {
      _running = false;
    }
  }

  static Future<Map<String, dynamic>?> _findPending() async {
    final res = await Api.i.call('GET', '/requests', query: {'scope': 'requested', 'status': 'accepted', 'pageSize': '20'});
    final raw = res['items'];
    if (raw is! List) return null;
    for (final e in raw) {
      final r = asMap(e);
      if (r['helperConfirmed'] == false && r['helper'] is Map) return r;
    }
    return null;
  }

  static void _toast(String msg) {
    messengerKey.currentState
      ?..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(msg)));
  }

  /// true: 수락/거절 중 하나를 처리함
  static Future<bool> _ask(Map<String, dynamic> r) async {
    final ctx = navKey.currentContext;
    if (ctx == null) return false;
    final helper = asMap(r['helper']);
    final nickname = '${helper['nickname'] ?? '누군가'}';
    final title = '${r['title'] ?? ''}';
    final id = (r['id'] as num).toInt();

    final accept = await showDialog<bool>(
      context: ctx,
      barrierDismissible: false, // 수락/거절 중 하나를 골라야 한다
      builder: (dialogCtx) => PopScope(
        canPop: false,
        child: AlertDialog(
          title: const Text('도움 요청 수락'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('$nickname님이 "$title" 요청을 수락했습니다.\n수락할까요?'),
                HelperStatsInline(requestId: id), // 이 도우미의 성공률 (믿을 만한 사람인지 참고)
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.of(dialogCtx).pop(false), child: const Text('거절')),
            FilledButton(onPressed: () => Navigator.of(dialogCtx).pop(true), child: const Text('수락')),
          ],
        ),
      ),
    );
    if (accept == null) return false;

    try {
      if (accept) {
        await Api.i.call('POST', '/requests/$id/confirm');
        Realtime.i.requestChanged(id);
        navKey.currentState?.push(MaterialPageRoute<void>(
          builder: (_) => ChatScreen(requestId: id, requestTitle: title, peerName: nickname),
        ));
      } else {
        await Api.i.call('POST', '/requests/$id/reject');
        Realtime.i.requestChanged(id);
        _toast('거절했어요. 요청은 다시 다른 도우미를 기다려요.');
      }
      return true;
    } on ApiException catch (e) {
      // 그 사이 도우미가 포기했거나 시간이 지난 경우 등
      _toast(e.message);
      return false;
    }
  }
}
