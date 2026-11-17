import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';
import '../widgets/request_widgets.dart';
import '../widgets/ui.dart';
import 'exchange_screen.dart';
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
  'exchange': '환전 신청',
  'adjust': '조정 / 환불',
};

const Map<String, String> _exStatusLabels = {
  'pending': '확인 중',
  'approved': '승인됨',
  'paid': '지급 완료',
  'rejected': '거절됨 (포인트 환불)',
};

/// 포인트: 잔액, 광고 보너스, 환전, 적립/사용 내역, 환전 내역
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

  Future<void> watchAd() async {
    final ad = await Navigator.of(context).push<Map<String, dynamic>>(
      MaterialPageRoute<Map<String, dynamic>>(builder: (_) => const MockAdScreen(placement: 'reward_bonus')),
    );
    if (ad == null || !mounted) return;
    final bonus = (ad['bonusPoints'] as num?)?.toInt() ?? 0;
    toast(bonus > 0 ? '+$bonus 포인트를 받았어요!' : '광고 시청이 끝났어요.');
    await load();
  }

  Future<void> exchange() async {
    final ok = await Navigator.of(context).push<bool>(
      MaterialPageRoute<bool>(builder: (_) => ExchangeScreen(summary: summary)),
    );
    if (ok == true) {
      toast('환전 신청이 접수됐어요. 확인 후 지급돼요.');
      await load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final bal = (summary['balance'] as num?)?.toInt() ?? 0;
    final won = (summary['balanceWon'] as num?)?.toInt() ?? 0;
    final ex = asMap(summary['exchange']);
    final ab = asMap(summary['adBonus']);
    final bonusLeft = ((ab['dailyLimit'] as num?)?.toInt() ?? 0) - ((ab['usedToday'] as num?)?.toInt() ?? 0);
    final canExchange = ex['canExchangeNow'] == true;

    String exchangeHint() {
      if (canExchange) return '';
      final used = (ex['usedToday'] as num?)?.toInt() ?? 0;
      final limit = (ex['dailyLimit'] as num?)?.toInt() ?? 0;
      if (used >= limit) return '오늘 환전 신청 횟수를 다 썼어요.';
      return '${_num((ex['minPoints'] as num?)?.toInt() ?? 0)}포인트부터 환전할 수 있어요.';
    }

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
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
            children: [
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(20),
                  child: Column(
                    children: [
                      const HeroIcon(icon: Icons.savings_outlined, size: 56, color: Color(0xFF8A5A00), background: AppColors.honeySoft),
                      const SizedBox(height: 10),
                      const Text('보유 포인트', style: TextStyle(color: AppColors.inkSoft, fontWeight: FontWeight.w700)),
                      const SizedBox(height: 4),
                      Text('${_num(bal)} P', style: const TextStyle(fontSize: 36, fontWeight: FontWeight.w900)),
                      Text('약 ${_num(won)}원', style: const TextStyle(fontSize: 12, color: AppColors.inkSoft)),
                      const SizedBox(height: 16),
                      Row(
                        children: [
                          Expanded(
                            child: OutlinedButton.icon(
                              onPressed: bonusLeft > 0 ? watchAd : null,
                              icon: const Icon(Icons.smart_display_outlined, size: 18),
                              label: Text(bonusLeft > 0 ? '광고 보고 +${ab['pointsPerView'] ?? 0}P' : '오늘 보너스 끝'),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: FilledButton(
                              onPressed: canExchange ? exchange : null,
                              child: const Text('환전하기'),
                            ),
                          ),
                        ],
                      ),
                      if (bonusLeft > 0) ...[
                        const SizedBox(height: 6),
                        Text('오늘 광고 보너스 $bonusLeft회 남음', style: const TextStyle(fontSize: 12, color: AppColors.inkSoft)),
                      ],
                      if (!canExchange) ...[
                        const SizedBox(height: 4),
                        Text(exchangeHint(), style: const TextStyle(fontSize: 12, color: AppColors.inkSoft)),
                      ],
                    ],
                  ),
                ),
              ),
              if (exchanges.isNotEmpty) ...[
                const SectionLabel('환전 내역'),
                for (final e in exchanges)
                  Card(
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
                Card(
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
                              style: TextStyle(fontWeight: FontWeight.w800, color: d > 0 ? AppColors.sage : AppColors.danger),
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
