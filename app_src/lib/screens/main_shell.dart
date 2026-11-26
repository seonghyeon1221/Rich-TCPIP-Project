import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/realtime.dart';
import '../theme.dart';
import '../widgets/ui.dart';
import 'activity_screen.dart';
import 'home_screen.dart';
import 'profile_screen.dart';
import 'requests_screen.dart';
import 'shop_screen.dart';

/// 로그인 + 그룹 가입이 끝난 뒤의 메인 화면.
///  - 폰(좁은 화면): 아래쪽 탭
///  - 크롬/태블릿(넓은 화면): 위쪽 메뉴 + 화면마다 2열
class MainShell extends StatefulWidget {
  const MainShell({super.key, required this.state});

  final AppState state;

  @override
  State<MainShell> createState() => _MainShellState();
}

class _Tab {
  const _Tab(this.label, this.icon, this.selectedIcon);

  final String label;
  final IconData icon;
  final IconData selectedIcon;
}

// 설정은 '내 정보' 오른쪽 위 톱니바퀴로 옮겼다
const List<_Tab> _tabs = [
  _Tab('홈', Icons.home_outlined, Icons.home_rounded),
  _Tab('요청', Icons.volunteer_activism_outlined, Icons.volunteer_activism),
  _Tab('상점', Icons.storefront_outlined, Icons.storefront_rounded),
  _Tab('내 활동', Icons.list_alt_outlined, Icons.list_alt),
  _Tab('내 정보', Icons.person_outline, Icons.person),
];
const int _activityTab = 3;

class _MainShellState extends State<MainShell> {
  int index = 0;
  int homeVersion = 0;
  int shopVersion = 0;
  int profileVersion = 0;

  @override
  void initState() {
    super.initState();
    widget.state.groupSwitched.addListener(_onGroupSwitched);
  }

  @override
  void dispose() {
    widget.state.groupSwitched.removeListener(_onGroupSwitched);
    super.dispose();
  }

  /// Wi-Fi 가 바뀌어 이미 가입한 다른 그룹으로 넘어갔을 때: 홈으로 돌아가 안내
  void _onGroupSwitched() {
    final name = widget.state.groupSwitched.value;
    if (name == null || !mounted) return;
    widget.state.groupSwitched.value = null;
    select(0);
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(
        content: Row(children: [
          const Icon(Icons.wifi_rounded, color: Colors.white, size: 18),
          const SizedBox(width: 8),
          Expanded(child: Text('Wi-Fi 가 바뀌어 \'$name\' 그룹으로 전환됐어요')),
        ]),
      ));
  }

  void select(int i) {
    setState(() {
      index = i;
      if (i == 0) homeVersion += 1; // 홈으로 돌아오면 새로 불러온다
      if (i == 2) shopVersion += 1; // 상점: 잔액/보관함 갱신
      if (i == 4) profileVersion += 1; // 내 정보로 돌아오면 포인트/성공률/배지를 새로 불러온다
    });
  }

  /// "내 활동" 탭 아이콘: 안 읽은 채팅 개수 배지
  Widget activityIcon(bool selected) {
    return ListenableBuilder(
      listenable: Realtime.i,
      builder: (context, _) => Badge(
        isLabelVisible: Realtime.i.chatUnread > 0,
        label: Text(Realtime.i.chatUnread > 99 ? '99+' : '${Realtime.i.chatUnread}'),
        child: Icon(selected ? Icons.list_alt : Icons.list_alt_outlined),
      ),
    );
  }

  Widget topNav() {
    final group = asMap(widget.state.network['group']);
    return Material(
      color: AppColors.card,
      child: Container(
        height: 64,
        padding: const EdgeInsets.symmetric(horizontal: 24),
        decoration: BoxDecoration(border: Border(bottom: BorderSide(color: AppColors.line))),
        child: Row(
          children: [
            Text('리치', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700, color: AppColors.ink, letterSpacing: -0.8)),
            const SizedBox(width: 32),
            for (var i = 0; i < _tabs.length; i++)
              _TopTab(label: _tabs[i].label, selected: i == index, badge: i == _activityTab, onTap: () => select(i)),
            const Spacer(),
            if ('${group['name'] ?? ''}'.isNotEmpty)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                decoration: BoxDecoration(color: AppColors.card2, borderRadius: BorderRadius.circular(999)),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const OnlineDot(size: 7),
                    const SizedBox(width: 4),
                    Text('${group['name']}', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: AppColors.ink)),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final pages = IndexedStack(
      index: index,
      children: [
        HomeScreen(state: widget.state, version: homeVersion, onOpenRequests: () => select(1)),
        const RequestsScreen(),
        ShopScreen(state: widget.state, version: shopVersion),
        const ActivityScreen(),
        ProfileScreen(state: widget.state, version: profileVersion),
      ],
    );
    return LayoutBuilder(
      builder: (context, c) {
        final wide = c.maxWidth >= kWideBreakpoint;
        if (wide) {
          return Scaffold(
            body: Column(
              children: [
                topNav(),
                Expanded(child: pages),
              ],
            ),
          );
        }
        return Scaffold(
          body: pages,
          bottomNavigationBar: DecoratedBox(
            decoration: BoxDecoration(border: Border(top: BorderSide(color: AppColors.line))),
            child: NavigationBar(
              selectedIndex: index,
              onDestinationSelected: select,
              destinations: [
                for (var i = 0; i < _tabs.length; i++)
                  NavigationDestination(
                    icon: i == _activityTab ? activityIcon(false) : Icon(_tabs[i].icon),
                    selectedIcon: i == _activityTab ? activityIcon(true) : Icon(_tabs[i].selectedIcon),
                    label: _tabs[i].label,
                  ),
              ],
            ),
          ),
        );
      },
    );
  }
}

/// 위쪽 메뉴의 탭 한 칸 (선택되면 파란 밑줄)
class _TopTab extends StatelessWidget {
  const _TopTab({required this.label, required this.selected, required this.onTap, this.badge = false});

  final String label;
  final bool selected;
  final bool badge; // 안 읽은 채팅 표시(내 활동)
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      child: Container(
        height: 64,
        padding: const EdgeInsets.symmetric(horizontal: 14),
        decoration: BoxDecoration(
          border: Border(bottom: BorderSide(color: selected ? AppColors.ink : Colors.transparent, width: 2)),
        ),
        alignment: Alignment.center,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              label,
              style: TextStyle(
                fontSize: 15,
                fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                color: selected ? AppColors.ink : AppColors.inkSoft,
              ),
            ),
            if (badge)
              ListenableBuilder(
                listenable: Realtime.i,
                builder: (context, _) => Realtime.i.chatUnread > 0
                    ? Container(
                        margin: const EdgeInsets.only(left: 6),
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                        decoration: BoxDecoration(color: AppColors.live, borderRadius: BorderRadius.circular(999)),
                        child: Text(
                          Realtime.i.chatUnread > 99 ? '99+' : '${Realtime.i.chatUnread}',
                          style: const TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w700),
                        ),
                      )
                    : const SizedBox.shrink(),
              ),
          ],
        ),
      ),
    );
  }
}
