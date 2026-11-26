import 'package:flutter/material.dart';

import '../screens/notifications_screen.dart';
import '../services/realtime.dart';

/// 화면 오른쪽 위의 알림 아이콘 (안 읽은 알림 개수 배지 포함). 누르면 알림함이 열린다.
class BellButton extends StatelessWidget {
  const BellButton({super.key});

  @override
  Widget build(BuildContext context) {
    return IconButton(
      tooltip: '알림',
      icon: ListenableBuilder(
        listenable: Realtime.i,
        builder: (context, _) => Badge(
          isLabelVisible: Realtime.i.unread > 0,
          label: Text(Realtime.i.unread > 99 ? '99+' : '${Realtime.i.unread}'),
          child: const Icon(Icons.notifications_outlined),
        ),
      ),
      onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const NotificationsScreen())),
    );
  }
}
