import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';
import '../widgets/request_widgets.dart';
import '../widgets/ui.dart';
import 'premium_screen.dart';

/// 회원 등급: 누적 도움 횟수에 따른 자동 등급 + 프리미엄(유료) 안내
class MembershipScreen extends StatefulWidget {
  const MembershipScreen({super.key, required this.state});

  final AppState state;

  @override
  State<MembershipScreen> createState() => _MembershipScreenState();
}

class _MembershipScreenState extends State<MembershipScreen> {
  Map<String, dynamic> data = {};
  bool loading = true;
  String? error;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final res = await Api.i.call('GET', '/membership');
      if (!mounted) return;
      setState(() {
        data = res;
        loading = false;
        error = null;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        error = e.message;
        loading = false;
      });
    }
  }

  Future<void> openPremium() async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => PremiumScreen(state: widget.state)));
    if (mounted) await load();
  }

  @override
  Widget build(BuildContext context) {
    final tier = asMap(data['tier']);
    final next = data['next'] is Map ? asMap(data['next']) : null;
    final premium = asMap(data['premium']);
    final total = (data['totalHelpCount'] as num?)?.toInt() ?? 0;
    final active = premium['active'] == true;
    final tiers = data['tiers'] is List ? (data['tiers'] as List).map((e) => asMap(e)).toList() : <Map<String, dynamic>>[];
    final limit = tier['dailyRequestLimit'];

    return Scaffold(
      appBar: AppBar(title: const Text('회원 등급')),
      body: SafeArea(child: Builder(builder: (context) {
        if (loading) return const Center(child: CircularProgressIndicator());
        if (error != null && data.isEmpty) {
          return Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(error!, textAlign: TextAlign.center),
                  const SizedBox(height: 12),
                  FilledButton(
                    onPressed: () {
                      setState(() => loading = true);
                      load();
                    },
                    child: const Text('다시 시도'),
                  ),
                ],
              ),
            ),
          );
        }
        final minNext = (next?['minHelpCount'] as num?)?.toInt() ?? 0;
        return RefreshIndicator(
          onRefresh: load,
          child: ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
            children: [
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(20),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(active ? '프리미엄 등급' : '${tier['name'] ?? ''} 등급', style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w900)),
                      const SizedBox(height: 4),
                      Text('누적 도움 $total회'),
                      const SizedBox(height: 12),
                      if (next != null) ...[
                        ClipRRect(
                          borderRadius: BorderRadius.circular(999),
                          child: LinearProgressIndicator(
                            value: minNext == 0 ? 1 : (total / minNext).clamp(0, 1).toDouble(),
                            minHeight: 10,
                            backgroundColor: AppColors.coralSoft,
                          ),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          active
                              ? '활동 등급 기준 · ${tier['name']} → ${next['name']} 까지 ${next['remaining'] ?? 0}회 남았어요 (프리미엄이 끝나면 적용돼요)'
                              : '${next['name']} 등급까지 ${next['remaining'] ?? 0}회 남았어요',
                          style: const TextStyle(fontSize: 12, color: AppColors.inkSoft),
                        ),
                      ] else
                        const Text('가장 높은 등급이에요!', style: TextStyle(fontSize: 12, color: AppColors.inkSoft)),
                      const SizedBox(height: 12),
                      Text(limit == null ? '하루 도움 요청: 제한 없음 (프리미엄)' : '하루 도움 요청: 최대 $limit건'),
                    ],
                  ),
                ),
              ),
              Card(
                child: ListTile(
                  leading: Icon(Icons.workspace_premium, color: active ? AppColors.honey : null),
                  title: Text(active ? '프리미엄 이용 중' : '프리미엄'),
                  subtitle: Text(active
                      ? '${clockText(premium['until']?.toString())} 까지'
                      : '요청 횟수 제한 없음 · 이름 옆 움직이는 이모티콘'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: openPremium,
                ),
              ),
              const SectionLabel('등급 안내'),
              for (final t in tiers)
                Card(
                  // 프리미엄이면 가장 높은 "프리미엄 등급"이 현재 등급이다 (아래 항목에 표시)
                  color: !active && t['current'] == true ? AppColors.coralSoft : null,
                  child: ListTile(
                    leading: Icon(!active && t['current'] == true ? Icons.radio_button_checked : Icons.radio_button_unchecked),
                    title: Text('${t['name']}', style: const TextStyle(fontWeight: FontWeight.w800)),
                    subtitle: Text('누적 도움 ${t['minHelpCount']}회 이상  ·  하루 요청 ${t['dailyRequestLimit']}건'),
                  ),
                ),
              Card(
                color: active ? AppColors.coralSoft : null,
                child: ListTile(
                  leading: Icon(active ? Icons.radio_button_checked : Icons.workspace_premium, color: active ? null : AppColors.honey),
                  title: const Text('프리미엄', style: TextStyle(fontWeight: FontWeight.w800)),
                  subtitle: const Text('유료 · 하루 요청 제한 없음 · 움직이는 이모티콘'),
                ),
              ),
              const SizedBox(height: 8),
              const Text('일반 등급은 도움을 완료할 때마다 자동으로 올라가요. 프리미엄은 그보다 위의 유료 등급이에요.', style: TextStyle(fontSize: 12, color: AppColors.inkSoft)),
            ],
          ),
        );
      })),
    );
  }
}
