import 'dart:async';

import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/realtime.dart';
import '../theme.dart';
import '../widgets/animated_emoji.dart';
import '../widgets/bell_button.dart';
import '../widgets/join_group.dart';
import '../widgets/profile_edit_sheet.dart';
import '../widgets/stat_widgets.dart';
import '../widgets/ui.dart';
import 'favorites_screen.dart';
import 'membership_screen.dart';
import 'points_screen.dart';
import 'reviews_screen.dart';
import 'settings_screen.dart';
import 'shop_screen.dart';
import 'wifi_groups_screen.dart';

int _int(Object? v) => (v is num) ? v.toInt() : int.tryParse('$v') ?? 0;

/// 오늘 사용량 한 줄 (라벨 + n / 한도 + 진행 막대)
class _UsageBar extends StatelessWidget {
  const _UsageBar({required this.label, required this.used, required this.limit, required this.unlimitedText});

  final String label;
  final int used;
  final int? limit;
  final String unlimitedText;

  @override
  Widget build(BuildContext context) {
    final lim = limit;
    final full = lim != null && lim > 0 && used >= lim;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Text(label, style: const TextStyle(fontWeight: FontWeight.w600)),
            const Spacer(),
            Text(
              lim == null ? unlimitedText : '$used / $lim',
              style: TextStyle(color: full ? AppColors.danger : AppColors.inkSoft, fontWeight: FontWeight.w700, fontSize: 13),
            ),
          ],
        ),
        if (lim != null && lim > 0) ...[
          const SizedBox(height: 6),
          ClipRRect(
            borderRadius: BorderRadius.circular(999),
            child: LinearProgressIndicator(
              value: (used / lim).clamp(0.0, 1.0),
              minHeight: 6,
              backgroundColor: AppColors.card2,
              color: full ? AppColors.danger : AppColors.accent,
            ),
          ),
        ],
      ],
    );
  }
}

/// 내 정보: 프로필 · 도우미 성공률 · 업적 배지 · 포인트 · 오늘 사용량 · 등급 · 받은 후기 · 단골 도우미
/// (차단 관리는 설정 > 개인정보 및 안전에만 둔다)
class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key, required this.state, this.version = 0});

  final AppState state;
  final int version; // 탭으로 돌아올 때마다 올라가서 성공률/배지를 새로 불러오게 한다

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  Map<String, dynamic>? stats;
  List<dynamic> badges = [];
  String? statsError;

  AppState get state => widget.state;

  @override
  void initState() {
    super.initState();
    state.addListener(_onState);
    loadStats();
    // 도움을 완료하거나 후기를 받으면 성공률·별점·배지가 바뀐다 → 바로 다시 불러온다
    localSub = Realtime.i.localChanges.listen((_) {
      if (mounted) loadStats();
    });
    sub = Realtime.i.events.listen((_) {
      if (mounted) loadStats();
    });
  }

  StreamSubscription<int?>? localSub;
  StreamSubscription<Map<String, dynamic>>? sub;

  @override
  void dispose() {
    state.removeListener(_onState);
    localSub?.cancel();
    sub?.cancel();
    super.dispose();
  }

  @override
  void didUpdateWidget(ProfileScreen old) {
    super.didUpdateWidget(old);
    if (old.version != widget.version) {
      state.loadMe();
      loadStats();
    }
  }

  void _onState() {
    if (mounted) setState(() {});
  }

  Future<void> loadStats() async {
    try {
      final res = await Api.i.call('GET', '/me/stats');
      if (!mounted) return;
      setState(() {
        stats = asMap(res['stats']);
        badges = res['badges'] is List ? res['badges'] as List : <dynamic>[];
        statsError = null;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => statsError = e.message);
    }
  }

  Future<void> refresh() async {
    await Future.wait<void>([state.loadMe(), loadStats()]);
  }

  void open(Widget w) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => w));

  Widget headerCard(Map<String, dynamic> me, Map<String, dynamic> group, bool isPremium, String tierLabel) {
    final nick = '${me['nickname'] ?? ''}';
    return Column(
      children: [
        // 프로필
        RaisedCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // 사진·닉네임을 누르면 프로필 편집 (사진 / 닉네임 30일에 한 번 / 프리미엄 이모티콘)
              InkWell(
                borderRadius: BorderRadius.circular(12),
                onTap: () => showProfileEditSheet(context, state),
                child: Row(
                  children: [
                    Avatar(name: nick, size: 56, emoji: me['emoji'] as String?, photoUrl: me['avatarUrl'] as String?),
                    const SizedBox(width: Gap.lg),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Flexible(
                                child: Text.rich(
                                  TextSpan(children: nameSpans(me, emojiSize: 18)),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                      fontSize: AppType.h2, fontWeight: FontWeight.w700, color: AppColors.ink, letterSpacing: -0.4),
                                ),
                              ),
                              const SizedBox(width: 4),
                              Icon(Icons.edit_rounded, size: 16, color: AppColors.inkMute), // 눌러서 편집할 수 있다는 표시
                            ],
                          ),
                          const SizedBox(height: 6),
                          Row(
                            children: [
                              Pill(
                                '$tierLabel 등급',
                                color: isPremium ? AppColors.gold : AppColors.accent,
                                background: isPremium ? AppColors.goldSoft : AppColors.accentSoft,
                                icon: isPremium ? Icons.workspace_premium : null,
                              ),
                              const SizedBox(width: Gap.sm),
                              Text('누적 도움 ${me['totalHelpCount'] ?? 0}회',
                                  style: TextStyle(color: AppColors.inkSoft, fontSize: AppType.caption)),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: Gap.lg),
              // 그룹 줄을 누르면 내 Wi-Fi 그룹 (가입 전이면 가입 창)
              InkWell(
                borderRadius: BorderRadius.circular(10),
                onTap: () => state.isMember ? open(WifiGroupsScreen(state: state)) : showJoinGroupSheet(context, state),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: Gap.md, vertical: 10),
                  decoration: BoxDecoration(color: AppColors.card2, borderRadius: BorderRadius.circular(10)),
                  child: Row(
                    children: [
                      Icon(Icons.wifi_rounded, size: 16, color: AppColors.inkSoft),
                      const SizedBox(width: Gap.sm),
                      Expanded(
                        child: Text(
                          state.isMember
                              ? '${group['name'] ?? ''}${group['memberCount'] != null ? '  ·  멤버 ${group['memberCount']}명' : ''}'
                              : '아직 그룹에 가입하지 않았어요',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: AppType.sub, fontWeight: FontWeight.w500, color: AppColors.ink),
                        ),
                      ),
                      Text(state.isMember ? '내 Wi-Fi 그룹' : '가입하기',
                          style: TextStyle(
                              fontSize: AppType.caption,
                              color: state.isMember ? AppColors.inkSoft : AppColors.accent,
                              fontWeight: FontWeight.w600)),
                      Icon(Icons.chevron_right_rounded, size: 18, color: AppColors.inkMute),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
        // 포인트 + 자주 쓰는 기능 바로가기
        RaisedCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              InkWell(
                borderRadius: BorderRadius.circular(10),
                onTap: () => open(PointsScreen(state: state)),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('내 포인트', style: TextStyle(fontSize: AppType.sub, color: AppColors.inkSoft, fontWeight: FontWeight.w500)),
                          const SizedBox(height: 6),
                          Text('${fmtP(me['points'])}P',
                              style: TextStyle(
                                  fontSize: AppType.display, fontWeight: FontWeight.w700, color: AppColors.ink, letterSpacing: -0.6)),
                        ],
                      ),
                    ),
                    Icon(Icons.chevron_right_rounded, color: AppColors.inkMute),
                  ],
                ),
              ),
              const SizedBox(height: Gap.xl),
              Row(
                children: [
                  _Shortcut(
                      icon: Icons.receipt_long_rounded,
                      label: '적립 내역',
                      color: AppColors.accent,
                      onTap: () => open(PointsScreen(state: state))),
                  _Shortcut(
                      icon: Icons.storefront_rounded, label: '기프티콘 교환', color: AppColors.gold, onTap: () => open(ShopScreen(state: state))),
                  _Shortcut(
                      icon: Icons.confirmation_number_rounded,
                      label: '보관함',
                      color: AppColors.ok,
                      onTap: () => open(const GifticonsScreen())),
                  _Shortcut(
                    icon: Icons.workspace_premium_rounded,
                    label: '등급·프리미엄',
                    color: const Color(0xFF8B5CF6),
                    onTap: () => open(MembershipScreen(state: state)),
                  ),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }

  Future<void> confirmLeave() => confirmLeaveGroup(context, state);

  Widget usageCard(Map<String, dynamic> reqLimit, Map<String, dynamic> helpLimit) {
    return RaisedCard(
      child: Padding(
        padding: EdgeInsets.zero,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('오늘 사용량', style: TextStyle(fontWeight: FontWeight.w700, fontSize: AppType.title)),
            const SizedBox(height: Gap.lg),
            _UsageBar(
              label: '도움 요청',
              used: _int(reqLimit['used']),
              limit: reqLimit['limit'] == null ? null : _int(reqLimit['limit']),
              unlimitedText: '제한 없음 (프리미엄)',
            ),
            const SizedBox(height: 14),
            _UsageBar(
              label: '도움 수락',
              used: _int(helpLimit['used']),
              limit: helpLimit['limit'] == null ? null : _int(helpLimit['limit']),
              unlimitedText: '제한 없음',
            ),
          ],
        ),
      ),
    );
  }

  Widget badgeSection() {
    final earned = badges.where((b) => b is Map && b['earned'] == true).length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SectionLabel('업적 배지  $earned / ${badges.length}'),
        if (badges.isEmpty)
          Padding(
            padding: const EdgeInsets.all(12),
            child: Text(statsError ?? '불러오는 중…', style: TextStyle(color: AppColors.inkSoft)),
          )
        else
          BadgeGrid(badges: badges),
        const SizedBox(height: 12),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final me = state.me;
    final tier = asMap(me['tier']);
    final premium = asMap(me['premium']);
    final limits = asMap(me['limits']);
    final reqLimit = asMap(limits['request']);
    final helpLimit = asMap(limits['helpAccept']);
    final group = asMap(state.network['group']);
    final isPremium = premium['active'] == true;
    final tierLabel = isPremium ? '프리미엄' : '${tier['name'] ?? ''}'; // 프리미엄이면 일반 등급 대신 프리미엄 등급으로 표시

    return Scaffold(
      appBar: AppBar(
        title: const Text('내 정보'),
        actions: [
          const BellButton(),
          IconButton(tooltip: '설정', icon: const Icon(Icons.settings_outlined), onPressed: () => open(SettingsScreen(state: state))),
          const SizedBox(width: 4),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: refresh,
        child: me.isEmpty
            ? ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                children: const [Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))],
              )
            : LayoutBuilder(
                builder: (context, c) {
                  final wide = c.maxWidth >= 760;
                  final left = <Widget>[
                    if (!state.isMember) JoinGroupBanner(state: state),
                    headerCard(me, group, isPremium, tierLabel),
                    SuccessCard(stats: stats),
                  ];
                  final right = <Widget>[
                    badgeSection(),
                    usageCard(reqLimit, helpLimit),
                    MenuGroup(
                      title: '활동',
                      children: [
                        ListTile(
                          leading: GlowIcon(icon: Icons.star_rounded, size: 36, color: AppColors.gold),
                          title: const Text('받은 후기'),
                          subtitle: Text(ratingText(stats == null ? null : stats!['rating'])),
                          trailing: Icon(Icons.chevron_right_rounded, color: AppColors.inkMute),
                          onTap: () => open(const ReviewsScreen()),
                        ),
                        ListTile(
                          leading: GlowIcon(icon: Icons.favorite_rounded, size: 36, color: AppColors.danger),
                          title: const Text('단골 도우미'),
                          subtitle: const Text('고마운 도우미를 저장하고 먼저 알려요'),
                          trailing: Icon(Icons.chevron_right_rounded, color: AppColors.inkMute),
                          onTap: () => state.isMember ? open(const FavoritesScreen()) : showLockedNotice(context, state),
                        ),
                      ],
                    ),
                    MenuGroup(
                      title: 'Wi-Fi 그룹',
                      children: [
                        ListTile(
                          leading: GlowIcon(icon: Icons.wifi_rounded, size: 36, color: AppColors.accent),
                          title: const Text('내 Wi-Fi 그룹'),
                          subtitle: const Text('Wi-Fi 마다 따로 있는 내 그룹 보기'),
                          trailing: Icon(Icons.chevron_right_rounded, color: AppColors.inkMute),
                          onTap: () => open(WifiGroupsScreen(state: state)),
                        ),
                        if (state.isMember)
                          ListTile(
                            leading: GlowIcon(icon: Icons.logout_rounded, size: 36, color: AppColors.danger),
                            title: Text('이 그룹에서 나가기', style: TextStyle(color: AppColors.danger)),
                            subtitle: const Text('포인트·등급·기프티콘은 그대로 남아요'),
                            onTap: confirmLeave,
                          )
                        else
                          ListTile(
                            leading: GlowIcon(icon: Icons.group_add_rounded, size: 36, color: AppColors.accent),
                            title: Text('이 Wi-Fi 그룹에 가입하기', style: TextStyle(color: AppColors.accent, fontWeight: FontWeight.w600)),
                            subtitle: const Text('요청·도와주기·랭킹을 함께할 수 있어요'),
                            onTap: () => showJoinGroupSheet(context, state),
                          ),
                      ],
                    ),
                  ];
                  return ListView(
                    physics: const AlwaysScrollableScrollPhysics(),
                    padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.sm, Gap.lg, Gap.xxxl),
                    children: [
                      if (wide)
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Expanded(child: Column(children: left)),
                            const SizedBox(width: Gap.lg),
                            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: right)),
                          ],
                        )
                      else ...[
                        ...left,
                        ...right,
                      ],
                    ],
                  );
                },
              ),
      ),
    );
  }
}

/// 포인트 카드 아래 바로가기 한 칸: 연한 색 아이콘 + 짧은 이름
class _Shortcut extends StatelessWidget {
  const _Shortcut({required this.icon, required this.label, required this.color, required this.onTap});

  final IconData icon;
  final String label;
  final Color color;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: Column(
            children: [
              GlowIcon(icon: icon, size: 44, color: color),
              const SizedBox(height: 8),
              Text(label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: AppType.caption, fontWeight: FontWeight.w500, color: AppColors.ink)),
            ],
          ),
        ),
      ),
    );
  }
}
