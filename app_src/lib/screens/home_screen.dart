import 'package:flutter/material.dart';

import '../app_state.dart';
import '../theme.dart';
import '../widgets/animated_emoji.dart';
import '../widgets/group_name_dialog.dart';
import '../widgets/server_dialog.dart';
import '../widgets/ui.dart';
import 'blocks_screen.dart';
import 'membership_screen.dart';
import 'points_screen.dart';

String _num(Object? v) {
  final n = (v is num) ? v.toInt() : int.tryParse('$v') ?? 0;
  final s = n.abs().toString();
  final buf = StringBuffer();
  for (var i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 == 0) buf.write(',');
    buf.write(s[i]);
  }
  return n < 0 ? '-$buf' : buf.toString();
}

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
              minHeight: 8,
              backgroundColor: AppColors.coralSoft,
              color: full ? AppColors.danger : AppColors.coral,
            ),
          ),
        ],
      ],
    );
  }
}

/// 홈: 내 정보(등급/포인트) + 오늘 사용량 + 그룹/멤버십/차단 바로가기
class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key, required this.state});

  final AppState state;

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
        title: Text('리치  ·  ${group['name'] ?? ''}'),
        actions: [
          IconButton(tooltip: '설정', icon: const Icon(Icons.settings_outlined), onPressed: () => showServerDialog(context)),
          IconButton(tooltip: '로그아웃', icon: const Icon(Icons.logout), onPressed: state.logout),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: state.loadMe,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.all(16),
          children: [
            if (me.isEmpty)
              const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
            else ...[
              // 프로필 + 포인트 (코랄 그라데이션 카드)
              Container(
                padding: const EdgeInsets.all(20),
                margin: const EdgeInsets.only(bottom: 12),
                decoration: BoxDecoration(
                  gradient: const LinearGradient(
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                    colors: [Color(0xFFE8703F), AppColors.coral],
                  ),
                  borderRadius: BorderRadius.circular(24),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('안녕하세요 👋', style: TextStyle(color: Colors.white70, fontSize: 13)),
                    const SizedBox(height: 4),
                    Text.rich(
                      TextSpan(children: nameSpans(me, emojiSize: 22)),
                      style: const TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.w900),
                    ),
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        Pill(
                          '$tierLabel 등급',
                          color: AppColors.coral,
                          background: Colors.white,
                          icon: isPremium ? Icons.workspace_premium : null,
                        ),
                        const SizedBox(width: 8),
                        Text('누적 도움 ${me['totalHelpCount'] ?? 0}회', style: const TextStyle(color: Colors.white, fontSize: 13)),
                      ],
                    ),
                    const SizedBox(height: 16),
                    Material(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(16),
                      child: InkWell(
                        borderRadius: BorderRadius.circular(16),
                        onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => PointsScreen(state: state))),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                          child: Row(
                            children: [
                              const Icon(Icons.savings_outlined, color: AppColors.honey),
                              const SizedBox(width: 10),
                              const Expanded(
                                child: Text('내 포인트', style: TextStyle(fontWeight: FontWeight.w700, color: AppColors.ink)),
                              ),
                              Text(
                                '${_num(me['points'])} P',
                                style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900, color: AppColors.ink),
                              ),
                              const Icon(Icons.chevron_right, color: AppColors.inkSoft),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              Card(
                child: ListTile(
                  leading: const Icon(Icons.wifi_rounded),
                  title: Text('${group['name'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w800)),
                  subtitle: Text(group['customName'] != null
                      ? '내가 정한 이름 · 기본 이름: ${group['defaultName'] ?? ''} · 나에게만 보여요'
                      : '${group['memberCount'] ?? 0}명 · 원하는 이름으로 바꿀 수 있어요 (나에게만 보여요)'),
                  trailing: const Icon(Icons.edit_outlined, size: 20),
                  onTap: () => showGroupNameDialog(context, state),
                ),
              ),
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('오늘 사용량', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                      const SizedBox(height: 14),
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
              ),
              Card(
                child: ListTile(
                  leading: Icon(Icons.workspace_premium, color: isPremium ? AppColors.honey : null),
                  title: const Text('회원 등급 · 프리미엄', style: TextStyle(fontWeight: FontWeight.w800)),
                  subtitle: Text(isPremium ? '프리미엄 이용 중' : '등급 안내 · 프리미엄 혜택'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => MembershipScreen(state: state))),
                ),
              ),
              Card(
                child: ListTile(
                  leading: const Icon(Icons.block),
                  title: const Text('차단 관리', style: TextStyle(fontWeight: FontWeight.w800)),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const BlocksScreen())),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
