import 'dart:async';

import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/realtime.dart';
import '../theme.dart';
import '../widgets/animated_emoji.dart';
import '../widgets/bell_button.dart';
import '../widgets/join_group.dart';
import '../widgets/member_profile.dart';
import '../widgets/ui.dart';
import 'board_screen.dart';
import 'create_request_screen.dart';
import 'wifi_groups_screen.dart';

/// 홈: "지금 연결된 Wi-Fi 그룹" 이 주인공.
///  - 리치는 위치가 아니라 같은 Wi-Fi 에 연결된 사람끼리만 모인다 → 맨 위에 지금 Wi-Fi 그룹과 접속 중 인원
///  - 요청 목록은 '요청' 탭에만 둔다 (홈에는 요약과 바로가기만)
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.state, this.version = 0, required this.onOpenRequests});

  final AppState state;
  final int version; // 탭으로 돌아올 때마다 올라가서 새로 불러오게 한다
  final VoidCallback onOpenRequests;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  Map<String, dynamic>? board;
  List<Map<String, dynamic>> groups = [];
  List<Map<String, dynamic>> top = [];
  String? error;
  bool creating = false;
  StreamSubscription<Map<String, dynamic>>? sub;
  StreamSubscription<int?>? localSub;
  Timer? debounce;

  AppState get state => widget.state;

  @override
  void initState() {
    super.initState();
    state.addListener(_onState);
    load();
    sub = Realtime.i.events.listen((_) {
      debounce?.cancel();
      debounce = Timer(const Duration(milliseconds: 700), () {
        if (mounted) load(quiet: true);
      });
    });
    // 내가 요청 상태를 바꾸면(수락/완료/취소 등) 현황판도 바로 갱신
    localSub = Realtime.i.localChanges.listen((_) {
      if (mounted) load(quiet: true);
    });
  }

  @override
  void didUpdateWidget(HomeScreen old) {
    super.didUpdateWidget(old);
    if (old.version != widget.version) load(quiet: true);
  }

  @override
  void dispose() {
    state.removeListener(_onState);
    sub?.cancel();
    localSub?.cancel();
    debounce?.cancel();
    super.dispose();
  }

  int? _lastGroupId;

  int _lastGroupsVersion = 0;
  void _onState() {
    if (!mounted) return;
    // Wi-Fi 가 바뀌어 그룹이 달라졌으면 홈 내용을 새 그룹 것으로 다시 불러온다
    // 그룹 이름을 바꾸거나 가입/나가기를 했어도(groupsVersion) 그룹 카드가 바로 바뀌게 다시 불러온다
    if (state.groupId != _lastGroupId || state.groupsVersion != _lastGroupsVersion) {
      _lastGroupId = state.groupId;
      _lastGroupsVersion = state.groupsVersion;
      load(quiet: true);
    } else {
      setState(() {});
    }
  }

  List<Map<String, dynamic>> _list(Object? raw) => raw is List ? raw.map((e) => asMap(e)).toList() : [];

  Future<void> load({bool quiet = false}) async {
    _lastGroupId = state.groupId;
    _lastGroupsVersion = state.groupsVersion;
    if (!state.isMember) return; // 가입 전에는 그룹 정보를 불러오지 않는다 (잠금 화면)
    if (!quiet) setState(() => error = null);
    try {
      final results = await Future.wait([
        Api.i.call('GET', '/requests/board'),
        Api.i.call('GET', '/groups/mine'),
        Api.i.call('GET', '/groups/ranking', query: {'period': 'week'}),
      ]);
      if (!mounted) return;
      setState(() {
        board = results[0];
        groups = _list(results[1]['groups']);
        top = _list(results[2]['top']).take(3).toList();
        error = null;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      if (board == null || !quiet) setState(() => error = e.message);
    }
  }

  Future<void> create() async {
    if (creating) return;
    setState(() => creating = true);
    try {
      final res = await Api.i.call('GET', '/categories');
      final cats = _list(res['categories']);
      if (!mounted) return;
      final created = await Navigator.of(context).push<bool>(
        MaterialPageRoute<bool>(builder: (_) => CreateRequestScreen(categories: cats)),
      );
      if (created == true && mounted) {
        await load(quiet: true);
        widget.onOpenRequests();
      }
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => creating = false);
    }
  }

  void push(Widget w) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => w));

  /// 가입 전 홈: 화면 구성은 그대로 보여 주되 버튼은 비활성화하고 가입 안내를 띄운다
  Widget _lockedBody() {
    final net = state.network;
    final g = asMap(net['group']);
    final isNew = net['state'] == 'no_group';
    void locked() => showLockedNotice(context, state);
    return Scaffold(
      appBar: AppBar(
        title: const Text('리치', style: TextStyle(fontWeight: FontWeight.w700, letterSpacing: -0.6)),
        actions: const [BellButton(), SizedBox(width: 4)],
      ),
      body: RefreshIndicator(
        onRefresh: state.recheckNetwork,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.xs, Gap.lg, Gap.xxxl),
          children: [
            JoinGroupBanner(state: state),
            RaisedCard(
              onTap: () => showJoinGroupSheet(context, state),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  StatePill('가입 전', color: AppColors.inkSoft, background: AppColors.card2),
                  const SizedBox(height: Gap.md),
                  Text(isNew ? '이 Wi-Fi 에는 아직 그룹이 없어요' : '${g['name'] ?? '이 Wi-Fi 그룹'}',
                      style: TextStyle(fontSize: AppType.h1, fontWeight: FontWeight.w700, color: AppColors.ink, letterSpacing: -0.5)),
                  const SizedBox(height: Gap.sm),
                  if (!isNew)
                    Row(
                      children: [
                        const OnlineDot(),
                        const SizedBox(width: 6),
                        Text('지금 접속 ${g['onlineCount'] ?? 0}명',
                            style: TextStyle(fontSize: AppType.sub, fontWeight: FontWeight.w600, color: AppColors.ink)),
                        Text('  ·  멤버 ${g['memberCount'] ?? 0}명', style: TextStyle(fontSize: AppType.sub, color: AppColors.inkSoft)),
                      ],
                    )
                  else
                    Text('가입하면 이 Wi-Fi 의 첫 그룹이 만들어져요', style: TextStyle(fontSize: AppType.sub, color: AppColors.inkSoft)),
                ],
              ),
            ),
            const SizedBox(height: Gap.md),
            Row(
              children: [
                Expanded(
                  child: _ActionTile(
                      icon: Icons.add_rounded, color: AppColors.accent, title: '도움 요청', sub: '그룹 가입 후 사용 가능', onTap: locked, locked: true),
                ),
                const SizedBox(width: Gap.sm),
                Expanded(
                  child: _ActionTile(
                      icon: Icons.volunteer_activism_rounded,
                      color: AppColors.ok,
                      title: '도와주기',
                      sub: '그룹 가입 후 사용 가능',
                      onTap: locked,
                      locked: true),
                ),
              ],
            ),
            const SectionLabel('오늘 이 그룹'),
            RaisedCard(
              onTap: locked,
              padding: const EdgeInsets.symmetric(vertical: Gap.xl, horizontal: Gap.sm),
              child: Opacity(
                opacity: 0.35,
                child: Row(
                  children: [
                    const _Metric(label: '기다리는 중', value: '-'),
                    _vline(),
                    const _Metric(label: '진행 중', value: '-'),
                    _vline(),
                    const _Metric(label: '오늘 완료', value: '-'),
                    _vline(),
                    const _Metric(label: '평균 수락', value: '-'),
                  ],
                ),
              ),
            ),
            const SizedBox(height: Gap.sm),
            Row(
              children: [
                Icon(Icons.lock_rounded, size: 16, color: AppColors.inkSoft),
                const SizedBox(width: 6),
                Expanded(
                  child: Text('그룹에 가입하여야 사용 가능합니다.',
                      style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft, fontWeight: FontWeight.w500)),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (!state.isMember) return _lockedBody();
    final b = board;
    final sum = asMap(b?['summary']);
    final g = state.group;
    final online = (g['onlineCount'] as num?)?.toInt() ?? 0;
    final members = (g['memberCount'] as num?)?.toInt() ?? (sum['members'] as num?)?.toInt() ?? 0;
    final waiting = (sum['waiting'] as num?)?.toInt() ?? 0;

    return Scaffold(
      appBar: AppBar(
        title: const Text('리치', style: TextStyle(fontWeight: FontWeight.w700, letterSpacing: -0.6)),
        actions: const [BellButton(), SizedBox(width: 4)],
      ),
      body: RefreshIndicator(
        onRefresh: () async {
          await state.recheckNetwork();
          await load();
        },
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.xs, Gap.lg, Gap.xxxl),
          children: [
            _WifiHero(
              name: '${g['name'] ?? ''}',
              online: online,
              members: members,
              onTap: () => push(WifiGroupsScreen(state: state)),
            ),
            const SizedBox(height: Gap.md),
            // 행동 두 개: 부탁하기 / 도와주기
            Row(
              children: [
                Expanded(
                  child: _ActionTile(
                    icon: Icons.add_rounded,
                    color: AppColors.accent,
                    title: '도움 요청',
                    sub: '같은 Wi-Fi 멤버에게 부탁해요',
                    onTap: creating ? null : create,
                  ),
                ),
                const SizedBox(width: Gap.sm),
                Expanded(
                  child: _ActionTile(
                    icon: Icons.volunteer_activism_rounded,
                    color: AppColors.ok,
                    title: waiting > 0 ? '도와주기 $waiting' : '도와주기',
                    sub: waiting > 0 ? '기다리는 요청이 있어요' : '지금은 조용해요',
                    onTap: widget.onOpenRequests,
                  ),
                ),
              ],
            ),
            if (error != null && b == null) ...[
              const SizedBox(height: Gap.xl),
              RaisedCard(
                child: Column(
                  children: [
                    Text(error!, textAlign: TextAlign.center, style: TextStyle(color: AppColors.inkSoft)),
                    const SizedBox(height: Gap.md),
                    OutlinedButton(onPressed: load, child: const Text('다시 시도')),
                  ],
                ),
              ),
            ],
            if (b != null) ...[
              SectionLabel('오늘 이 그룹', trailing: _LiveDot(label: 'LIVE')),
              RaisedCard(
                padding: const EdgeInsets.symmetric(vertical: Gap.xl, horizontal: Gap.sm),
                onTap: widget.onOpenRequests,
                child: Row(
                  children: [
                    _Metric(label: '기다리는 중', value: '$waiting', color: AppColors.accent),
                    _vline(),
                    _Metric(label: '진행 중', value: '${sum['active'] ?? 0}', color: AppColors.live),
                    _vline(),
                    _Metric(label: '오늘 완료', value: '${sum['doneToday'] ?? 0}', color: AppColors.ok),
                    _vline(),
                    _Metric(
                      label: '평균 수락',
                      value: sum['avgAcceptMin'] is num ? '${(sum['avgAcceptMin'] as num).toInt()}분' : '-',
                    ),
                  ],
                ),
              ),
            ],
            SectionLabel(
              '내 Wi-Fi 그룹',
              trailing: _MoreLink(onTap: () => push(WifiGroupsScreen(state: state))),
            ),
            SizedBox(
              height: 132,
              child: ListView(
                scrollDirection: Axis.horizontal,
                clipBehavior: Clip.none,
                children: [
                  for (final x in groups) _GroupChipCard(group: x),
                  const _NewWifiCard(),
                ],
              ),
            ),
            SectionLabel(
              '이번 주 그룹 랭킹',
              trailing: _MoreLink(onTap: () => push(_RankingPage(state: state))),
            ),
            RaisedCard(
              padding: const EdgeInsets.symmetric(vertical: Gap.sm),
              onTap: () => push(_RankingPage(state: state)),
              child: top.isEmpty
                  ? Padding(
                      padding: const EdgeInsets.all(Gap.xl),
                      child: Text('이번 주 첫 도움을 완료하면 이름이 올라가요',
                          textAlign: TextAlign.center, style: TextStyle(color: AppColors.inkSoft, fontSize: AppType.sub)),
                    )
                  : Column(
                      children: [
                        for (final r in top)
                          MemberTap(
                            // 누르면 간략 프로필
                            nickname: '${r['nickname'] ?? ''}',
                            child: Padding(
                              padding: const EdgeInsets.symmetric(horizontal: Gap.xl, vertical: 10),
                              child: Row(
                                children: [
                                  SizedBox(
                                    width: 28,
                                    child: Text('${r['rank'] ?? ''}',
                                        style: TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w700, color: AppColors.accent)),
                                  ),
                                  Avatar(name: '${r['nickname'] ?? ''}', size: 32, emoji: r['emoji'] as String?, photoUrl: r['avatarUrl'] as String?),
                                  const SizedBox(width: Gap.md),
                                  Expanded(
                                    child: Text.rich(TextSpan(children: nameSpans(r)), // 프리미엄 이모티콘은 움직인다
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w500)),
                                  ),
                                  Text('${r['count'] ?? 0}건', style: TextStyle(fontSize: AppType.sub, color: AppColors.inkSoft)),
                                ],
                              ),
                            ),
                          ),
                      ],
                    ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _vline() => Container(width: 1, height: 28, color: AppColors.line);
}

/// 맨 위 Wi-Fi 그룹 카드: 그룹 이름 + 지금 접속 중 인원(초록 점) + 멤버 수
class _WifiHero extends StatelessWidget {
  const _WifiHero({required this.name, required this.online, required this.members, required this.onTap});

  final String name;
  final int online;
  final int members;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return RaisedCard(
      onTap: onTap,
      padding: const EdgeInsets.all(Gap.xl),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                decoration: BoxDecoration(color: AppColors.accentSoft, borderRadius: BorderRadius.circular(6)),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(Icons.wifi_rounded, size: 14, color: AppColors.accent),
                    const SizedBox(width: 4),
                    Text('지금 연결된 Wi-Fi 그룹',
                        style: TextStyle(fontSize: AppType.micro, fontWeight: FontWeight.w600, color: AppColors.accent)),
                  ],
                ),
              ),
              const Spacer(),
              Icon(Icons.chevron_right_rounded, color: AppColors.inkMute),
            ],
          ),
          const SizedBox(height: Gap.md),
          Text(name.isEmpty ? '이 Wi-Fi 그룹' : name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: AppType.h1, fontWeight: FontWeight.w700, color: AppColors.ink, letterSpacing: -0.5)),
          const SizedBox(height: Gap.sm),
          Row(
            children: [
              const OnlineDot(),
              const SizedBox(width: 6),
              Text('지금 접속 $online명', style: TextStyle(fontSize: AppType.sub, fontWeight: FontWeight.w600, color: AppColors.ink)),
              Text('  ·  멤버 $members명', style: TextStyle(fontSize: AppType.sub, color: AppColors.inkSoft)),
            ],
          ),
          const SizedBox(height: Gap.lg),
          Text('같은 Wi-Fi 에 연결된 사람만 이 그룹을 볼 수 있어요. Wi-Fi 가 바뀌면 그 곳의 그룹으로 자동 전환돼요.',
              style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft, height: 1.5)),
        ],
      ),
    );
  }
}

class _ActionTile extends StatelessWidget {
  const _ActionTile({required this.icon, required this.color, required this.title, required this.sub, this.onTap, this.locked = false});

  final IconData icon;
  final Color color;
  final String title;
  final String sub;
  final VoidCallback? onTap;
  final bool locked; // 가입 전: 흐리게 + 자물쇠 (누르면 안내만)

  @override
  Widget build(BuildContext context) {
    return RaisedCard(
      margin: EdgeInsets.zero,
      onTap: onTap,
      padding: const EdgeInsets.all(Gap.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              GlowIcon(icon: icon, size: 40, color: locked ? AppColors.inkMute : color),
              const Spacer(),
              if (locked) Icon(Icons.lock_rounded, size: 18, color: AppColors.inkMute),
            ],
          ),
          const SizedBox(height: Gap.md),
          Text(title,
              style: TextStyle(
                  fontSize: AppType.title,
                  fontWeight: FontWeight.w700,
                  letterSpacing: -0.3,
                  color: locked ? AppColors.inkMute : AppColors.ink)),
          const SizedBox(height: 2),
          Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft)),
        ],
      ),
    );
  }
}

class _Metric extends StatelessWidget {
  const _Metric({required this.label, required this.value, this.color});

  final String label;
  final String value;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Column(
        children: [
          Text(value,
              style: TextStyle(
                fontSize: 20,
                fontWeight: FontWeight.w700,
                letterSpacing: -0.4,
                color: (color != null && value != '0' && value != '-') ? color : AppColors.ink,
              )),
          const SizedBox(height: 4),
          Text(label, style: TextStyle(fontSize: AppType.micro, color: AppColors.inkSoft)),
        ],
      ),
    );
  }
}

class _LiveDot extends StatelessWidget {
  const _LiveDot({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) => StatePill(label, color: AppColors.live, background: AppColors.liveSoft, dot: true);
}

class _MoreLink extends StatelessWidget {
  const _MoreLink({required this.onTap});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: BorderRadius.circular(8),
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text('전체 보기', style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft, fontWeight: FontWeight.w500)),
            Icon(Icons.chevron_right_rounded, size: 18, color: AppColors.inkMute),
          ],
        ),
      ),
    );
  }
}

/// 가로로 넘기는 내 Wi-Fi 그룹 카드 (지금 연결된 그룹만 '연결됨')
class _GroupChipCard extends StatelessWidget {
  const _GroupChipCard({required this.group});

  final Map<String, dynamic> group;

  @override
  Widget build(BuildContext context) {
    final current = group['isCurrent'] == true;
    return Container(
      width: 168,
      margin: const EdgeInsets.only(right: Gap.sm),
      padding: const EdgeInsets.all(Gap.lg),
      decoration: BoxDecoration(
        color: AppColors.card,
        borderRadius: BorderRadius.circular(kRadius),
        border: current ? Border.all(color: AppColors.accent, width: 1.5) : null,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(current ? Icons.wifi_rounded : Icons.wifi_off_rounded, size: 22, color: current ? AppColors.accent : AppColors.inkMute),
          const Spacer(),
          Text('${group['name'] ?? ''}',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w600, color: current ? AppColors.ink : AppColors.inkSoft)),
          const SizedBox(height: 4),
          Text(
            current ? '연결됨 · ${group['onlineCount'] ?? 0}명 접속' : '이 Wi-Fi 에서 열려요',
            style: TextStyle(fontSize: AppType.micro, color: current ? AppColors.ok : AppColors.inkMute, fontWeight: FontWeight.w500),
          ),
        ],
      ),
    );
  }
}

class _NewWifiCard extends StatelessWidget {
  const _NewWifiCard();

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 168,
      padding: const EdgeInsets.all(Gap.lg),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(kRadius),
        border: Border.all(color: AppColors.line, width: 1.2),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.add_link_rounded, size: 22, color: AppColors.inkSoft),
          const Spacer(),
          Text('새 Wi-Fi 연결', style: TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w600, color: AppColors.ink)),
          const SizedBox(height: 4),
          Text('그 곳 그룹이 자동으로 열려요', style: TextStyle(fontSize: AppType.micro, color: AppColors.inkSoft)),
        ],
      ),
    );
  }
}

class _RankingPage extends StatelessWidget {
  const _RankingPage({required this.state});

  final AppState state;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('그룹 랭킹')),
      body: RankingView(state: state),
    );
  }
}
