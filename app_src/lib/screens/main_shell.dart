import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/realtime.dart';
import '../theme.dart';
import '../widgets/join_group.dart';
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
  static const int _profileTab = 4;

  int index = 0;
  int homeVersion = 0;
  int shopVersion = 0;
  int profileVersion = 0;
  late bool member;

  @override
  void initState() {
    super.initState();
    member = widget.state.isMember;
    // 그룹 가입 전에는 '내 정보' 부터 보여 주고, 처음 한 번 "가입하시겠습니까?" 를 묻는다
    if (!member) {
      index = _profileTab;
      _askJoinOnce();
    }
    widget.state.groupSwitched.addListener(_onGroupSwitched);
    widget.state.addListener(_onState);
  }

  @override
  void dispose() {
    widget.state.groupSwitched.removeListener(_onGroupSwitched);
    widget.state.removeListener(_onState);
    super.dispose();
  }

  void _askJoinOnce() {
    if (widget.state.joinPromptShown) return;
    widget.state.joinPromptShown = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && !widget.state.isMember) showJoinGroupSheet(context, widget.state);
    });
  }

  /// 가입 상태가 바뀌었을 때: 가입하면 홈으로, (Wi-Fi 가 바뀌어) 가입 전 상태가 되면 내 정보로
  void _onState() {
    if (!mounted) return;
    final now = widget.state.isMember;
    if (now == member) return;
    setState(() => member = now);
    if (now) {
      select(0);
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text("'${widget.state.group['name'] ?? ''}' 그룹에 가입했어요. 이제 모든 기능을 쓸 수 있어요")));
    } else {
      select(_profileTab);
      if (widget.state.justLeft) {
        widget.state.justLeft = false; // 직접 나간 경우: 다시 묻지 않는다
      } else {
        widget.state.joinPromptShown = false; // 새 Wi-Fi 이므로 다시 한 번 묻는다
        _askJoinOnce();
      }
    }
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

  /// 가입 전 잠긴 탭: 요청, 내 활동 (홈은 화면 안에서 버튼만 잠그고, 상점·내 정보는 열려 있다)
  bool _locked(int i) => !member && (i == 1 || i == 3);

  Widget _lockIcon(IconData icon) => Stack(
        clipBehavior: Clip.none,
        children: [
          Icon(icon),
          Positioned(
            right: -6,
            bottom: -4,
            child: Container(
              padding: const EdgeInsets.all(2),
              decoration: BoxDecoration(color: AppColors.card, shape: BoxShape.circle),
              child: Icon(Icons.lock_rounded, size: 11, color: AppColors.inkSoft),
            ),
          ),
        ],
      );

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
            if (!member)
              FilledButton.icon(
                style: FilledButton.styleFrom(minimumSize: const Size(0, 38)),
                onPressed: () => showJoinGroupSheet(context, widget.state),
                icon: const Icon(Icons.wifi_rounded, size: 18),
                label: const Text('그룹 가입'),
              )
            else if ('${group['name'] ?? ''}'.isNotEmpty)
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
        // 가입 전에는 잠금 안내로 대신한다 (그룹 전용 API 를 부르지 않게)
        if (member)
          const RequestsScreen()
        else
          LockedFeature(
            state: widget.state,
            title: '도움 요청',
            icon: Icons.volunteer_activism_outlined,
            description: '같은 Wi-Fi 그룹의 이웃에게 도움을 요청하고, 다른 사람의 요청을 도울 수 있어요.',
          ),
        // 상점은 가입 전에도 둘러볼 수 있다 (교환만 가입 후)
        ShopScreen(state: widget.state, version: shopVersion),
        if (member)
          const ActivityScreen()
        else
          LockedFeature(
            state: widget.state,
            title: '내 활동',
            icon: Icons.list_alt_outlined,
            description: '내가 올린 요청과 내가 돕는 일을 한곳에서 볼 수 있어요.',
          ),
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
                    icon: _locked(i) ? _lockIcon(_tabs[i].icon) : (i == _activityTab ? activityIcon(false) : Icon(_tabs[i].icon)),
                    selectedIcon:
                        _locked(i) ? _lockIcon(_tabs[i].selectedIcon) : (i == _activityTab ? activityIcon(true) : Icon(_tabs[i].selectedIcon)),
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
