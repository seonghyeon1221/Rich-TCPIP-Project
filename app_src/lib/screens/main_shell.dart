import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/realtime.dart';
import 'activity_screen.dart';
import 'home_screen.dart';
import 'notifications_screen.dart';
import 'requests_screen.dart';

/// 로그인 + 그룹 가입이 끝난 뒤의 메인 화면 (하단 탭)
class MainShell extends StatefulWidget {
  const MainShell({super.key, required this.state});

  final AppState state;

  @override
  State<MainShell> createState() => _MainShellState();
}

class _MainShellState extends State<MainShell> {
  int index = 0;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: IndexedStack(
        index: index,
        children: [
          HomeScreen(state: widget.state),
          const RequestsScreen(),
          const ActivityScreen(),
          const NotificationsScreen(),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: index,
        onDestinationSelected: (i) {
          setState(() => index = i);
          if (i == 0) widget.state.loadMe(); // 홈으로 돌아오면 포인트/사용량을 새로 불러온다
        },
        destinations: [
          const NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home), label: '홈'),
          const NavigationDestination(icon: Icon(Icons.volunteer_activism_outlined), selectedIcon: Icon(Icons.volunteer_activism), label: '요청'),
          const NavigationDestination(icon: Icon(Icons.list_alt_outlined), selectedIcon: Icon(Icons.list_alt), label: '내 활동'),
          NavigationDestination(
            icon: ListenableBuilder(
              listenable: Realtime.i,
              builder: (context, _) => Badge(
                isLabelVisible: Realtime.i.unread > 0,
                label: Text(Realtime.i.unread > 99 ? '99+' : '${Realtime.i.unread}'),
                child: const Icon(Icons.notifications_outlined),
              ),
            ),
            selectedIcon: const Icon(Icons.notifications),
            label: '알림',
          ),
        ],
      ),
    );
  }
}
