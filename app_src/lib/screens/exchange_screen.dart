import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';
import 'mock_ad_screen.dart';

/// 환전 신청 (현금 / 기프티콘). 신청하면 포인트가 바로 차감되고, 운영자가 확인한 뒤 지급돼요.
/// 환전 직전에 광고를 한 번 시청해야 한다 (광고 수익이 환전 비용을 충당).
/// 결과: 신청이 접수되면 pop(true).
class ExchangeScreen extends StatefulWidget {
  const ExchangeScreen({super.key, required this.summary});

  final Map<String, dynamic> summary;

  @override
  State<ExchangeScreen> createState() => _ExchangeScreenState();
}

class _ExchangeScreenState extends State<ExchangeScreen> {
  final TextEditingController pointsCtrl = TextEditingController();
  String type = 'cash';
  bool busy = false;
  String? error;

  Map<String, dynamic> get ex => asMap(widget.summary['exchange']);
  int get balance => (widget.summary['balance'] as num?)?.toInt() ?? 0;
  int get minPoints => (ex['minPoints'] as num?)?.toInt() ?? 1000;
  int get unit => (ex['unitPoints'] as num?)?.toInt() ?? 100;
  int get won => (widget.summary['pointValueWon'] as num?)?.toInt() ?? 1;

  @override
  void initState() {
    super.initState();
    if (balance >= minPoints) pointsCtrl.text = '${balance - (balance % unit)}';
  }

  @override
  void dispose() {
    pointsCtrl.dispose();
    super.dispose();
  }

  String? validate() {
    final v = int.tryParse(pointsCtrl.text.trim());
    if (v == null) return '환전할 포인트를 숫자로 입력해 주세요.';
    if (v < minPoints) return '환전은 $minPoints포인트부터 가능해요.';
    if (v % unit != 0) return '환전은 $unit포인트 단위로만 가능해요.';
    if (v > balance) return '보유 포인트보다 많아요.';
    return null;
  }

  Future<void> submit() async {
    final bad = validate();
    if (bad != null) {
      setState(() => error = bad);
      return;
    }
    final pts = int.parse(pointsCtrl.text.trim());
    setState(() {
      busy = true;
      error = null;
    });
    try {
      // 1) 광고 시청 (취소하면 신청하지 않는다)
      final ad = await Navigator.of(context).push<Map<String, dynamic>>(
        MaterialPageRoute<Map<String, dynamic>>(builder: (_) => const MockAdScreen(placement: 'exchange_gate')),
      );
      if (ad == null || !mounted) {
        if (mounted) setState(() => busy = false);
        return;
      }
      // 2) 환전 신청
      await Api.i.call('POST', '/exchanges', body: {'type': type, 'points': pts, 'adLogId': ad['id']});
      if (!mounted) return;
      Navigator.of(context).pop(true);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final v = int.tryParse(pointsCtrl.text.trim());
    return Scaffold(
      appBar: AppBar(title: const Text('환전하기')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Card(
              child: ListTile(
                title: const Text('보유 포인트'),
                trailing: Text('$balance P', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w900)),
              ),
            ),
            const SizedBox(height: 12),
            SegmentedButton<String>(
              segments: const [
                ButtonSegment<String>(value: 'cash', label: Text('현금'), icon: Icon(Icons.payments_outlined)),
                ButtonSegment<String>(value: 'gifticon', label: Text('기프티콘'), icon: Icon(Icons.card_giftcard)),
              ],
              selected: {type},
              onSelectionChanged: (s) => setState(() => type = s.first),
            ),
            const SizedBox(height: 16),
            TextField(
              controller: pointsCtrl,
              keyboardType: TextInputType.number,
              onChanged: (_) => setState(() => error = null),
              decoration: InputDecoration(
                labelText: '환전할 포인트',
                helperText: '$minPoints포인트 이상, $unit포인트 단위${v != null ? '  ·  약 ${v * won}원' : ''}',
              ),
            ),
            if (error != null) ...[
              const SizedBox(height: 12),
              Text(error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
            ],
            const SizedBox(height: 16),
            FilledButton(
              onPressed: busy ? null : submit,
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Text(busy ? '처리 중…' : '광고 보고 신청하기'),
              ),
            ),
            const SizedBox(height: 12),
            const Text(
              '신청하면 포인트가 바로 차감되고, 운영자가 확인한 뒤 현금 또는 기프티콘이 지급돼요. 거절되면 포인트가 돌아와요.\n'
              '(지금은 시험용이라 실제 송금/발송은 이루어지지 않아요.)',
              style: TextStyle(fontSize: 12, color: AppColors.inkSoft),
            ),
          ],
        ),
      ),
    );
  }
}
