import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/realtime.dart';
import '../theme.dart';
import '../widgets/request_widgets.dart';
import '../widgets/ui.dart';
import 'shop_screen.dart';
import 'mock_ad_screen.dart';

String _num(int n) {
  final s = n.abs().toString();
  final buf = StringBuffer();
  for (var i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 == 0) buf.write(',');
    buf.write(s[i]);
  }
  return n < 0 ? '-$buf' : buf.toString();
}

const Map<String, String> _reasonLabels = {
  'help_reward': '도움 완료 보상',
  'ad_bonus': '광고 시청 보너스',
  'exchange': '기프티콘 교환',
  'adjust': '조정 / 환불',
};

const Map<String, String> _exStatusLabels = {
  'pending': '확인 중',
  'approved': '승인됨',
  'paid': '지급 완료',
  'rejected': '거절됨 (포인트 환불)',
};

/// 포인트: 잔액, 광고 보너스, 기프티콘 교환(상점), 적립/사용 내역, 교환 내역
class PointsScreen extends StatefulWidget {
  const PointsScreen({super.key, required this.state});

  final AppState state;

  @override
  State<PointsScreen> createState() => _PointsScreenState();
}

class _PointsScreenState extends State<PointsScreen> {
  Map<String, dynamic> summary = {};
  List<Map<String, dynamic>> history = [];
  List<Map<String, dynamic>> exchanges = [];
  int? nextBefore;
  bool loading = true;
  bool loadingMore = false;
  String? error;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final s = await Api.i.call('GET', '/points');
      final h = await Api.i.call('GET', '/points/history', query: {'limit': '30'});
      final e = await Api.i.call('GET', '/exchanges');
      if (!mounted) return;
      setState(() {
        summary = s;
        history = _list(h['items']);
        nextBefore = (h['nextBefore'] as num?)?.toInt();
        exchanges = _list(e['exchanges']);
        loading = false;
        error = null;
      });
      widget.state.loadMe(); // 홈의 포인트 표시도 갱신
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        error = e.message;
        loading = false;
      });
    }
  }

  List<Map<String, dynamic>> _list(Object? raw) => raw is List ? raw.map((e) => asMap(e)).toList() : [];

  Future<void> loadMore() async {
    final before = nextBefore;
    if (before == null || loadingMore) return;
    setState(() => loadingMore = true);
    try {
      final h = await Api.i.call('GET', '/points/history', query: {'limit': '30', 'before': '$before'});
      if (!mounted) return;
      setState(() {
        history = [...history, ..._list(h['items'])];
        nextBefore = (h['nextBefore'] as num?)?.toInt();
      });
    } on ApiException catch (e) {
      toast(e.message);
    } finally {
      if (mounted) setState(() => loadingMore = false);
    }
  }

  void toast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  bool get isPremium => asMap(widget.state.me['premium'])['active'] == true;
  bool claiming = false;

  /// 프리미엄: 광고 없이 바로 오늘의 보너스 받기
  Future<void> claimPremiumBonus() async {
    if (claiming) return;
    setState(() => claiming = true);
    try {
      final res = await Api.i.call('POST', '/ads/premium-bonus');
      final bonus = (asMap(res['ad'])['bonusPoints'] as num?)?.toInt() ?? 0;
      toast('+$bonus 포인트를 받았어요! (프리미엄은 광고 없이)');
      Realtime.i.accountChanged(); // 홈·내 정보의 포인트도 바로
    } on ApiException catch (e) {
      toast(e.message);
    } finally {
      if (mounted) setState(() => claiming = false);
    }
    await load();
  }

  Future<void> watchAd() async {
    if (isPremium) return claimPremiumBonus(); // 프리미엄은 광고를 보지 않는다
    final ad = await Navigator.of(context).push<Map<String, dynamic>>(
      MaterialPageRoute<Map<String, dynamic>>(builder: (_) => const MockAdScreen(placement: 'reward_bonus')),
    );
    if (ad == null || !mounted) return;
    final bonus = (ad['bonusPoints'] as num?)?.toInt() ?? 0;
    toast(bonus > 0 ? '+$bonus 포인트를 받았어요!' : '광고 시청이 끝났어요.');
    await load();
  }

  Future<void> openShop() async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => ShopScreen(state: widget.state)));
    await load();
  }

  @override
  Widget build(BuildContext context) {
    final bal = (summary['balance'] as num?)?.toInt() ?? 0;
    final won = (summary['balanceWon'] as num?)?.toInt() ?? 0;
    final ab = asMap(summary['adBonus']);
    final bonusLeft = ((ab['dailyLimit'] as num?)?.toInt() ?? 0) - ((ab['usedToday'] as num?)?.toInt() ?? 0);

    return Scaffold(
      appBar: AppBar(title: const Text('내 포인트')),
      body: SafeArea(child: Builder(builder: (context) {
        if (loading) return const Center(child: CircularProgressIndicator());
        if (error != null && summary.isEmpty) {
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
        return RefreshIndicator(
          onRefresh: load,
          child: ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.sm, Gap.lg, Gap.xxxl),
            children: [
              const DemoBanner(text: '광고와 기프티콘 교환은 시연용이에요. 실제 돈이나 상품은 오가지 않아요.'),
              RaisedCard(
                padding: const EdgeInsets.all(Gap.xxl),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('보유 포인트', style: TextStyle(color: AppColors.inkSoft, fontSize: AppType.sub, fontWeight: FontWeight.w500)),
                      const SizedBox(height: 6),
                      Text('${_num(bal)}P', style: TextStyle(fontSize: 32, fontWeight: FontWeight.w700, color: AppColors.ink, letterSpacing: -0.8)),
                      const SizedBox(height: 2),
                      Text('약 ${_num(won)}원', style: TextStyle(fontSize: AppType.sub, color: AppColors.inkSoft)),
                      const SizedBox(height: Gap.xxl),
                      Row(
                        children: [
                          Expanded(
                            child: OutlinedButton.icon(
                              onPressed: bonusLeft > 0 && !claiming ? watchAd : null,
                              icon: Icon(isPremium ? Icons.card_giftcard_rounded : Icons.smart_display_outlined, size: 18),
                              label: Text(bonusLeft <= 0
                                  ? '오늘 보너스 끝'
                                  : isPremium
                                      ? '보너스 받기 +${ab['pointsPerView'] ?? 0}P' // 프리미엄: 광고 없이
                                      : '광고 보고 +${ab['pointsPerView'] ?? 0}P'),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: FilledButton(
                              onPressed: openShop,
                              child: const Text('기프티콘 교환'),
                            ),
                          ),
                        ],
                      ),
                      if (bonusLeft > 0) ...[
                        const SizedBox(height: 6),
                        Text(isPremium ? '오늘 보너스 $bonusLeft회 남음 · 프리미엄은 광고 없이 받아요' : '오늘 광고 보너스 $bonusLeft회 남음',
                            style: TextStyle(fontSize: 12, color: AppColors.inkSoft)),
                      ],
                    ],
                  ),
              ),
              if (exchanges.isNotEmpty) ...[
                const SectionLabel('교환 내역'),
                for (final e in exchanges)
                  RaisedCard(
                    padding: const EdgeInsets.symmetric(vertical: Gap.xs),
                    margin: const EdgeInsets.only(bottom: Gap.sm),
                    child: ListTile(
                      leading: Icon(e['type'] == 'gifticon' ? Icons.card_giftcard : Icons.payments_outlined),
                      title: Text('${e['type'] == 'gifticon' ? '기프티콘' : '현금'}  ${_num((e['points'] as num?)?.toInt() ?? 0)}P'),
                      subtitle: Text('${_exStatusLabels['${e['status']}'] ?? e['status']}  ·  ${clockText(e['createdAt']?.toString())}'
                          '${e['payoutRef'] != null ? '\n지급 정보: ${e['payoutRef']}' : ''}'),
                      isThreeLine: e['payoutRef'] != null,
                    ),
                  ),
              ],
              const SectionLabel('적립 / 사용 내역'),
              if (history.isEmpty)
                const EmptyState(icon: Icons.receipt_long_outlined, title: '아직 내역이 없어요.', subtitle: '도움을 완료하면 포인트가 쌓여요.')
              else
                RaisedCard(
                  padding: const EdgeInsets.symmetric(vertical: Gap.sm),
                  child: Column(
                    children: [
                      for (final h in history)
                        Builder(builder: (context) {
                          final d = (h['delta'] as num?)?.toInt() ?? 0;
                          return ListTile(
                            dense: true,
                            title: Text(_reasonLabels['${h['reason']}'] ?? '${h['reason']}'),
                            subtitle: Text(clockText(h['createdAt']?.toString())),
                            trailing: Text(
                              '${d > 0 ? '+' : ''}${_num(d)} P',
                              style: TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w600, color: d > 0 ? AppColors.accent : AppColors.ink),
                            ),
                          );
                        }),
                    ],
                  ),
                ),
              if (nextBefore != null)
                Padding(
                  padding: const EdgeInsets.all(8),
                  child: OutlinedButton(onPressed: loadingMore ? null : loadMore, child: Text(loadingMore ? '불러오는 중…' : '더 보기')),
                ),
            ],
          ),
        );
      })),
    );
  }
}
