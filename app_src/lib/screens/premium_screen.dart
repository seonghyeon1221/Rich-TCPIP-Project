import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';
import '../widgets/animated_emoji.dart';
import '../widgets/request_widgets.dart';
import '../widgets/ui.dart';

/// 프리미엄: 구독(모의 결제) + 이름 옆 움직이는 이모티콘 고르기. 프리미엄은 하루 요청 횟수 제한이 없다.
class PremiumScreen extends StatefulWidget {
  const PremiumScreen({super.key, required this.state});

  final AppState state;

  @override
  State<PremiumScreen> createState() => _PremiumScreenState();
}

class _PremiumScreenState extends State<PremiumScreen> {
  Map<String, dynamic> info = {};
  bool loading = true;
  bool busy = false;
  String? error;

  bool get active => info['active'] == true;
  bool get mock => info['mockPayment'] == true;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final res = await Api.i.call('GET', '/premium');
      if (!mounted) return;
      setState(() {
        info = res;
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

  void toast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  String planName(String code) => code == 'year' ? '1년' : (code == 'month' ? '1개월' : code);

  Future<void> buy(Map<String, dynamic> plan) async {
    if (busy) return;
    if (!mock) {
      toast('결제 연동이 아직 준비되지 않았어요.');
      return;
    }
    final price = (plan['priceWon'] as num?)?.toInt() ?? 0;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('프리미엄 ${planName('${plan['code']}')}'),
        content: Text('${fmtNum(price)}원 (${plan['days']}일)\n\n시험용 결제예요. 실제로 돈이 나가지 않아요.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('취소')),
          FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('결제하기')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() => busy = true);
    try {
      final c = await Api.i.call('POST', '/premium/checkout', body: {'plan': plan['code']});
      final orderNo = asMap(c['order'])['orderNo'];
      await Api.i.call('POST', '/premium/confirm', body: {'orderNo': orderNo});
      toast('프리미엄이 시작됐어요!');
      widget.state.loadMe();
    } on ApiException catch (e) {
      toast(e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
    await load();
  }

  Future<void> setEmoji(String? emoji) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      final res = await Api.i.call('PUT', '/me/emoji', body: {'emoji': emoji});
      final p = asMap(res['premium']);
      if (mounted && p.isNotEmpty) setState(() => info = p);
      widget.state.loadMe();
    } on ApiException catch (e) {
      toast(e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final plans = info['plans'] is List ? (info['plans'] as List).map((e) => asMap(e)).toList() : <Map<String, dynamic>>[];
    final options = info['emojiOptions'] is List ? (info['emojiOptions'] as List).map((e) => '$e').toList() : <String>[];
    final current = info['emoji'] is String ? info['emoji'] as String : null;
    final nickname = '${widget.state.me['nickname'] ?? ''}';

    return Scaffold(
      appBar: AppBar(title: const Text('프리미엄')),
      body: SafeArea(child: Builder(builder: (context) {
        if (loading) return const Center(child: CircularProgressIndicator());
        if (error != null && info.isEmpty) {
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
                color: AppColors.honeySoft,
                child: Padding(
                  padding: const EdgeInsets.all(20),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          const Icon(Icons.workspace_premium, color: AppColors.honey, size: 30),
                          const SizedBox(width: 8),
                          Text(active ? '프리미엄 이용 중' : '프리미엄 혜택', style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w900)),
                        ],
                      ),
                      const SizedBox(height: 8),
                      if (active) Text('${clockText(info['until']?.toString())} 까지'),
                      const SizedBox(height: 4),
                      const Text('• 하루 도움 요청 횟수 제한 없음'),
                      const Text('• 이름 옆에 움직이는 이모티콘 표시'),
                    ],
                  ),
                ),
              ),
              if (mock)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 4),
                  child: Text('지금은 시험용 결제예요. 실제로 돈이 나가지 않아요.', style: TextStyle(fontSize: 12, color: AppColors.inkSoft)),
                ),
              for (final p in plans)
                Card(
                  child: ListTile(
                    title: Text('${planName('${p['code']}')}  ·  ${p['days']}일', style: const TextStyle(fontWeight: FontWeight.w800)),
                    subtitle: Text('${fmtNum((p['priceWon'] as num?)?.toInt() ?? 0)}원'),
                    trailing: FilledButton(
                      onPressed: busy ? null : () => buy(p),
                      child: Text(active ? '연장' : '시작'),
                    ),
                  ),
                ),
              if (active) ...[
                const SectionLabel('내 이모티콘'),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            const Text('미리보기  '),
                            Text.rich(
                              TextSpan(children: nameSpans({'nickname': nickname, 'emoji': current}, emojiSize: 20)),
                              style: const TextStyle(fontWeight: FontWeight.bold),
                            ),
                          ],
                        ),
                        const SizedBox(height: 12),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: [
                            for (final e in options)
                              ChoiceChip(
                                label: Text(e, style: const TextStyle(fontSize: 22)),
                                selected: current == e,
                                onSelected: busy ? null : (_) => setEmoji(e),
                              ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        TextButton(onPressed: busy || current == null ? null : () => setEmoji(null), child: const Text('이모티콘 없애기')),
                      ],
                    ),
                  ),
                ),
              ],
            ],
          ),
        );
      })),
    );
  }
}
