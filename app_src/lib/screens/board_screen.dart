import 'dart:async';

import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/realtime.dart';
import '../theme.dart';
import '../widgets/animated_emoji.dart';
import '../widgets/bell_button.dart';
import '../widgets/member_profile.dart';
import '../widgets/request_widgets.dart';
import '../widgets/ui.dart';
import 'create_request_screen.dart';
import 'request_detail_screen.dart';

String _twoDigits(int n) => n.toString().padLeft(2, '0');

String _todayText() {
  final d = DateTime.now();
  const names = ['월', '화', '수', '목', '금', '토', '일'];
  return '${d.month}월 ${d.day}일 (${names[d.weekday - 1]})';
}

String _hhmm(String? iso) {
  final t = iso == null ? null : DateTime.tryParse(iso);
  if (t == null) return '--:--';
  final l = t.toLocal();
  return '${_twoDigits(l.hour)}:${_twoDigits(l.minute)}';
}

/// 현황 탭: 우리 그룹 "오늘의 현황판" + 그룹 랭킹.
/// 폰에서는 위쪽 탭(현황판 | 랭킹)으로, 넓은 화면에서는 왼쪽 현황판 + 오른쪽 랭킹 2열로 보여 준다.
class BoardScreen extends StatefulWidget {
  const BoardScreen({super.key, required this.state, this.version = 0});

  final AppState state;
  final int version; // 탭으로 돌아올 때마다 올라가서 새로 불러오게 한다

  @override
  State<BoardScreen> createState() => _BoardScreenState();
}

class _BoardScreenState extends State<BoardScreen> {
  bool creating = false;
  int tick = 0; // 내가 요청을 올린 뒤 현황판을 바로 새로 불러오기 위한 번호

  Future<void> create() async {
    if (creating) return;
    setState(() => creating = true);
    try {
      final res = await Api.i.call('GET', '/categories');
      final raw = res['categories'];
      final cats = raw is List ? raw.map((e) => asMap(e)).toList() : <Map<String, dynamic>>[];
      if (!mounted) return;
      final created = await Navigator.of(context).push<bool>(
        MaterialPageRoute<bool>(builder: (_) => CreateRequestScreen(categories: cats)),
      );
      if (created == true && mounted) setState(() => tick += 1);
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => creating = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final group = asMap(widget.state.network['group']);
    final name = '${group['name'] ?? ''}';
    return LayoutBuilder(
      builder: (context, c) {
        final wide = c.maxWidth >= kWideBreakpoint - 120;
        final board = BoardView(version: widget.version * 1000 + tick);
        final ranking = RankingView(state: widget.state, version: widget.version * 1000 + tick);
        final fab = FloatingActionButton.extended(
          onPressed: create,
          icon: const Icon(Icons.add),
          label: const Text('도움 요청하기'),
        );
        if (wide) {
          return Scaffold(
            appBar: AppBar(title: Text(name.isEmpty ? '현황' : '$name 현황'), actions: const [BellButton()]),
            floatingActionButton: fab,
            body: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(flex: 6, child: board),
                VerticalDivider(width: 1, color: AppColors.line),
                Expanded(flex: 4, child: ranking),
              ],
            ),
          );
        }
        return DefaultTabController(
          length: 2,
          child: Scaffold(
            appBar: AppBar(
              title: Text(name.isEmpty ? '현황' : name),
              actions: const [BellButton()],
              bottom: const TabBar(tabs: [Tab(text: '현황판'), Tab(text: '그룹 랭킹')]),
            ),
            floatingActionButton: fab,
            body: TabBarView(children: [board, ranking]),
          ),
        );
      },
    );
  }
}

// ---------------------------------------------------------------- 현황판

class BoardView extends StatefulWidget {
  const BoardView({super.key, this.version = 0});

  final int version;

  @override
  State<BoardView> createState() => _BoardViewState();
}

class _BoardViewState extends State<BoardView> {
  Map<String, dynamic>? data;
  String? error;
  String filter = 'all'; // all | waiting | active | completed
  StreamSubscription<Map<String, dynamic>>? sub;
  StreamSubscription<int?>? localSub;
  Timer? debounce;
  Timer? ticker;

  @override
  void initState() {
    super.initState();
    load();
    sub = Realtime.i.events.listen((_) {
      debounce?.cancel();
      debounce = Timer(const Duration(milliseconds: 700), () {
        if (mounted) load(quiet: true);
      });
    });
    // 내가 이 기기에서 바꾼 것(수락·완료·취소 등)도 바로 반영
    localSub = Realtime.i.localChanges.listen((_) {
      if (mounted) load(quiet: true);
    });
    // 알림을 놓쳤을 때를 위해 가끔 조용히 새로 불러온다
    ticker = Timer.periodic(const Duration(seconds: 45), (_) {
      if (mounted) load(quiet: true);
    });
  }

  @override
  void dispose() {
    sub?.cancel();
    localSub?.cancel();
    debounce?.cancel();
    ticker?.cancel();
    super.dispose();
  }

  @override
  void didUpdateWidget(BoardView old) {
    super.didUpdateWidget(old);
    if (old.version != widget.version) load(quiet: true);
  }

  Future<void> load({bool quiet = false}) async {
    if (!quiet) setState(() => error = null);
    try {
      final res = await Api.i.call('GET', '/requests/board');
      if (!mounted) return;
      setState(() {
        data = res;
        error = null;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      if (data == null || !quiet) setState(() => error = e.message);
    }
  }

  bool matches(Map<String, dynamic> it) {
    final st = '${it['status']}';
    switch (filter) {
      case 'waiting':
        return st == 'waiting';
      case 'active':
        return st == 'accepted' || st == 'in_progress';
      case 'completed':
        return st == 'completed';
      default:
        return true;
    }
  }

  Future<void> openItem(Map<String, dynamic> it) async {
    final id = (it['id'] as num).toInt();
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => RequestDetailScreen(requestId: id)));
    if (mounted) load(quiet: true);
  }

  Widget chip(String key, String label) {
    return Padding(
      padding: const EdgeInsets.only(right: 8),
      child: ChoiceChip(
        label: Text(label),
        selected: filter == key,
        onSelected: (_) => setState(() => filter = key),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final d = data;
    if (d == null && error == null) return const Center(child: CircularProgressIndicator());
    if (d == null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(error ?? '', textAlign: TextAlign.center),
              const SizedBox(height: 12),
              FilledButton(onPressed: load, child: const Text('다시 시도')),
            ],
          ),
        ),
      );
    }
    final sum = asMap(d['summary']);
    final raw = d['items'];
    final items = (raw is List ? raw.map((e) => asMap(e)).toList() : <Map<String, dynamic>>[]).where(matches).toList();
    final avg = sum['avgAcceptMin'];

    return RefreshIndicator(
      onRefresh: load,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.sm, Gap.lg, 104),
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 0, 4, Gap.md),
            child: Row(
              children: [
                Text(_todayText(), style: TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w600, color: AppColors.ink)),
                const SizedBox(width: Gap.sm),
                StatePill('LIVE', color: AppColors.live, background: AppColors.liveSoft, dot: true),
                const Spacer(),
                Text(
                  [
                    if (_hhmm(d['updatedAt']?.toString()) != '--:--') '${_hhmm(d['updatedAt']?.toString())} 기준',
                    '멤버 ${sum['members'] ?? 0}명',
                  ].join(' · '),
                  style: TextStyle(fontSize: AppType.micro, color: AppColors.inkSoft),
                ),
              ],
            ),
          ),
          LayoutBuilder(builder: (context, c) {
            final cols = c.maxWidth >= 520 ? 4 : 2;
            const gap = Gap.sm;
            final w = (c.maxWidth - gap * (cols - 1)) / cols;
            Widget cell(Widget child) => SizedBox(width: w, child: child);
            return Wrap(
              spacing: gap,
              runSpacing: gap,
              children: [
                cell(StatCard(
                    label: '도움 기다리는 중', value: '${sum['waiting'] ?? 0}건', color: AppColors.accent, icon: Icons.hourglass_bottom_rounded)),
                cell(StatCard(label: '진행 중', value: '${sum['active'] ?? 0}건', color: AppColors.live, icon: Icons.directions_run_rounded)),
                cell(StatCard(
                    label: '오늘 완료', value: '${sum['doneToday'] ?? 0}건', color: AppColors.ok, icon: Icons.check_circle_outline_rounded)),
                cell(StatCard(
                  label: '평균 수락 시간',
                  value: avg is num ? '${avg.toInt()}분' : '-',
                  icon: Icons.timer_outlined,
                )),
              ],
            );
          }),
          const SizedBox(height: Gap.xl),
          SizedBox(
            height: 40,
            child: ListView(
              scrollDirection: Axis.horizontal,
              children: [
                chip('all', '전체'),
                chip('waiting', '대기'),
                chip('active', '진행'),
                chip('completed', '완료'),
              ],
            ),
          ),
          const SizedBox(height: Gap.md),
          if (items.isEmpty)
            const RaisedCard(
              child: EmptyState(
                icon: Icons.inbox_outlined,
                title: '아직 오늘 올라온 요청이 없어요',
                subtitle: '첫 도움 요청을 올려 보세요',
              ),
            )
          else
            RaisedCard(
              padding: const EdgeInsets.symmetric(vertical: Gap.sm),
              child: Column(
                children: [
                  for (var i = 0; i < items.length; i++) ...[
                    if (i > 0) Divider(indent: Gap.page, endIndent: Gap.page, color: AppColors.line),
                    BoardRow(
                      item: items[i],
                      onTap: (items[i]['status'] == 'waiting' || items[i]['isMine'] == true || items[i]['isHelping'] == true)
                          ? () => openItem(items[i])
                          : null,
                    ),
                  ],
                ],
              ),
            ),
        ],
      ),
    );
  }
}

/// 현황판 한 줄: [시각] [카테고리 + 제목] [상태]
class BoardRow extends StatelessWidget {
  const BoardRow({super.key, required this.item, this.onTap});

  final Map<String, dynamic> item;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final cat = asMap(item['category']);
    final status = '${item['status']}';
    final title = item['title'] as String?;
    final who = item['requesterNickname'] as String?;
    final mine = item['isMine'] == true;
    final helping = item['isHelping'] == true;
    final timeIso = status == 'completed' ? item['completedAt']?.toString() : item['createdAt']?.toString();
    final sub = <String>[
      if (mine) '내 요청',
      if (helping) '내가 돕는 중',
      if (status == 'waiting') remainingText(item['expiresAt']?.toString()),
    ].where((e) => e.isNotEmpty).join('  ·  ');

    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: Gap.page, vertical: 14),
        child: Row(
          children: [
            SizedBox(
              width: 48,
              child: Text(_hhmm(timeIso),
                  style: TextStyle(
                      fontSize: AppType.caption,
                      fontWeight: FontWeight.w500,
                      color: AppColors.inkSoft,
                      fontFeatures: const [FontFeature.tabularFigures()])),
            ),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title ?? '멤버의 ${cat['name'] ?? ''} 요청',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 4),
                  Text.rich(
                    TextSpan(children: [
                      TextSpan(text: '${cat['name'] ?? ''}'),
                      if (who != null) ...[
                        const TextSpan(text: '  ·  '),
                        ...nameSpans({'nickname': who, 'emoji': item['requesterEmoji']}, emojiSize: 13), // 요청자 + 프리미엄 움짤
                      ],
                      if (sub.isNotEmpty) TextSpan(text: '  ·  $sub'),
                    ]),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft),
                  ),
                ],
              ),
            ),
            const SizedBox(width: Gap.md),
            Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                StatusChip(status: status),
                const SizedBox(height: 6),
                Text('+${item['rewardPoints'] ?? 0}P',
                    style: TextStyle(fontSize: AppType.caption, fontWeight: FontWeight.w600, color: AppColors.gold)),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------- 그룹 랭킹

class RankingView extends StatefulWidget {
  const RankingView({super.key, required this.state, this.version = 0});

  final AppState state;
  final int version;

  @override
  State<RankingView> createState() => _RankingViewState();
}

class _RankingViewState extends State<RankingView> {
  String period = 'week'; // week | month | all
  Map<String, dynamic>? data;
  String? error;
  bool saving = false;
  StreamSubscription<Map<String, dynamic>>? sub;
  StreamSubscription<int?>? localSub;
  Timer? debounce;

  @override
  void initState() {
    super.initState();
    load();
    // 누가 도움을 완료하면(알림) / 내가 바꾸면(완료·숨기기·이모티콘) 순위를 바로 다시 불러온다
    sub = Realtime.i.events.listen((_) {
      debounce?.cancel();
      debounce = Timer(const Duration(milliseconds: 700), () {
        if (mounted) load(quiet: true);
      });
    });
    localSub = Realtime.i.localChanges.listen((_) {
      if (mounted) load(quiet: true);
    });
  }

  @override
  void dispose() {
    sub?.cancel();
    localSub?.cancel();
    debounce?.cancel();
    super.dispose();
  }

  @override
  void didUpdateWidget(RankingView old) {
    super.didUpdateWidget(old);
    if (old.version != widget.version) load(quiet: true);
  }

  Future<void> load({bool quiet = false}) async {
    if (!quiet) setState(() => error = null);
    try {
      final res = await Api.i.call('GET', '/groups/ranking', query: {'period': period});
      if (!mounted) return;
      setState(() {
        data = res;
        error = null;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      if (data == null || !quiet) setState(() => error = e.message);
    }
  }

  Future<void> setHidden(bool hidden) async {
    if (saving) return;
    setState(() => saving = true);
    try {
      await Api.i.call('PUT', '/me/ranking-visibility', body: {'hidden': hidden});
      await widget.state.loadMe();
      await load(quiet: true);
      Realtime.i.requestChanged(); // 홈의 "이번 주 그룹 랭킹"도 바로 반영
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  /// 1~3등은 금/은/동 메달, 그 아래는 숫자
  Widget rankBadge(int rank) {
    Color? c;
    if (rank == 1) {
      c = const Color(0xFFF5B400);
    } else if (rank == 2) {
      c = const Color(0xFF9AA4B2);
    } else if (rank == 3) {
      c = const Color(0xFFC9834A);
    }
    return Container(
      width: 32,
      height: 32,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: c == null ? Colors.transparent : c.withValues(alpha: AppColors.dark ? 0.22 : 0.16),
        shape: BoxShape.circle,
      ),
      child: Text(
        '$rank',
        style: TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w700, color: c ?? AppColors.inkSoft),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final d = data;
    final periodLabel = period == 'week' ? '이번 주' : (period == 'month' ? '이번 달' : '전체');
    final header = <Widget>[
      Padding(
        padding: const EdgeInsets.only(top: Gap.sm, bottom: Gap.md),
        child: SegmentedButton<String>(
          segments: const [
            ButtonSegment<String>(value: 'week', label: Text('이번 주')),
            ButtonSegment<String>(value: 'month', label: Text('이번 달')),
            ButtonSegment<String>(value: 'all', label: Text('전체')),
          ],
          selected: {period},
          showSelectedIcon: false,
          onSelectionChanged: (s) {
            setState(() => period = s.first);
            load();
          },
        ),
      ),
    ];
    if (d == null) {
      return ListView(
        padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.sm, Gap.lg, 104),
        children: [
          ...header,
          if (error == null)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else
            Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                children: [
                  Text(error!, textAlign: TextAlign.center),
                  const SizedBox(height: 12),
                  FilledButton(onPressed: load, child: const Text('다시 시도')),
                ],
              ),
            ),
        ],
      );
    }

    final me = asMap(d['me']);
    final hidden = me['hidden'] == true;
    final myRank = me['rank'];
    final raw = d['top'];
    final top = raw is List ? raw.map((e) => asMap(e)).toList() : <Map<String, dynamic>>[];

    return RefreshIndicator(
      onRefresh: load,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.sm, Gap.lg, 104),
        children: [
          ...header,
          // 내 순위 카드
          RaisedCard(
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('$periodLabel 내 순위',
                          style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft, fontWeight: FontWeight.w500)),
                      const SizedBox(height: 6),
                      Text(
                        myRank is num ? '${myRank.toInt()}위 · ${me['count'] ?? 0}건' : '아직 기록이 없어요',
                        style: TextStyle(fontSize: AppType.h1, fontWeight: FontWeight.w700, color: AppColors.ink, letterSpacing: -0.4),
                      ),
                    ],
                  ),
                ),
                GlowIcon(icon: Icons.emoji_events_rounded, size: 48, color: AppColors.gold),
              ],
            ),
          ),
          if (top.isEmpty)
            EmptyState(
              icon: Icons.leaderboard_outlined,
              title: '$periodLabel 순위가 아직 없어요',
              subtitle: '도움을 완료하면 이름이 올라가요!',
            )
          else
            RaisedCard(
              padding: const EdgeInsets.symmetric(vertical: Gap.sm),
              child: Column(
                children: [
                  for (final r in top)
                    MemberTap(
                      // 누르면 간략 프로필
                      nickname: '${r['nickname'] ?? ''}',
                      child: Container(
                        color: r['isMe'] == true ? AppColors.accentSoft.withValues(alpha: 0.6) : null,
                        padding: const EdgeInsets.symmetric(horizontal: Gap.page, vertical: 12),
                        child: Row(
                          children: [
                            rankBadge((r['rank'] as num?)?.toInt() ?? 99),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Text.rich(
                                TextSpan(children: [
                                  ...nameSpans(r), // 닉네임 + 프리미엄의 움직이는 이모티콘
                                  if (r['isMe'] == true)
                                    TextSpan(
                                        text: '  나',
                                        style: TextStyle(color: AppColors.accent, fontSize: AppType.micro, fontWeight: FontWeight.w600)),
                                ]),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w500),
                              ),
                            ),
                            Text('${r['count'] ?? 0}건', style: const TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w600)),
                          ],
                        ),
                      ),
                    ),
                ],
              ),
            ),
          RaisedCard(
            padding: EdgeInsets.zero,
            child: SwitchListTile(
              value: hidden,
              onChanged: saving ? null : setHidden,
              title: const Text('랭킹에서 내 이름 숨기기'),
              subtitle: const Text('켜면 다른 멤버의 순위표에 내가 안 나와요. 내 순위는 나에게만 보여요.'),
            ),
          ),
        ],
      ),
    );
  }
}
