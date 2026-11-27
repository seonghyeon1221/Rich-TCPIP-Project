import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/realtime.dart';
import '../theme.dart';
import 'stat_widgets.dart';
import 'ui.dart';

/// 별 5개 (읽기 전용)
class StarRow extends StatelessWidget {
  const StarRow({super.key, required this.rating, this.size = 18});

  final num rating;
  final double size;

  @override
  Widget build(BuildContext context) {
    final n = rating.round();
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var i = 1; i <= 5; i++)
          Icon(i <= n ? Icons.star_rounded : Icons.star_outline_rounded, size: size, color: AppColors.gold),
      ],
    );
  }
}

/// 별 5개 (눌러서 고르기)
class StarPicker extends StatelessWidget {
  const StarPicker({super.key, required this.value, required this.onChanged});

  final int value;
  final ValueChanged<int> onChanged;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var i = 1; i <= 5; i++)
          InkWell(
            borderRadius: BorderRadius.circular(20),
            onTap: () => onChanged(i),
            child: Padding(
              padding: const EdgeInsets.all(3),
              child: Icon(i <= value ? Icons.star_rounded : Icons.star_outline_rounded, size: 38, color: AppColors.gold),
            ),
          ),
      ],
    );
  }
}

/// 완료된 요청의 "도움은 어땠나요?" 카드: 별점·한 줄 후기, 팁(요청자 → 도우미), 단골 도우미 저장.
/// 서버(GET /requests/:id/feedback)가 지금 할 수 있는 것만 알려 주고, 앱은 그대로 보여 준다.
class FeedbackCard extends StatefulWidget {
  const FeedbackCard({super.key, required this.requestId});

  final int requestId;

  @override
  State<FeedbackCard> createState() => _FeedbackCardState();
}

class _FeedbackCardState extends State<FeedbackCard> {
  Map<String, dynamic>? fb;
  String? error;
  bool busy = false;
  int rating = 0;
  int tip = 0;
  final TextEditingController comment = TextEditingController();

  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void dispose() {
    comment.dispose();
    super.dispose();
  }

  Future<void> load() async {
    try {
      final res = await Api.i.call('GET', '/requests/${widget.requestId}/feedback');
      if (!mounted) return;
      setState(() {
        fb = asMap(res['feedback']);
        error = null;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => error = e.message);
    }
  }

  void toast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  /// 서버 호출 한 번 (중복 탭 방지 + 오류 안내). 성공하면 서버가 돌려준 최신 피드백으로 화면을 바꾼다.
  Future<void> run(Future<Map<String, dynamic>> Function() call, {String? done}) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      final res = await call();
      Realtime.i.requestChanged(widget.requestId); // 후기·단골 등으로 바뀐 숫자를 다른 화면도 바로 반영
      if (!mounted) return;
      setState(() => fb = asMap(res['feedback']));
      if (done != null) toast(done);
    } on ApiException catch (e) {
      toast(e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> sendReview() async {
    if (rating < 1) {
      toast('별점을 먼저 골라 주세요.');
      return;
    }
    final text = comment.text.trim();
    await run(
      () => Api.i.call('POST', '/requests/${widget.requestId}/review', body: <String, dynamic>{
        'rating': rating,
        if (text.isNotEmpty) 'comment': text,
      }),
      done: '후기를 보냈어요. 고맙습니다!',
    );
  }

  Future<void> sendTip() async {
    if (tip < 1) return;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('팁 ${fmtP(tip)}P를 줄까요?'),
        content: const Text('내 포인트가 도우미에게 옮겨져요. 한 번 준 팁은 돌려받을 수 없어요.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('취소')),
          FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('팁 주기')),
        ],
      ),
    );
    if (ok != true) return;
    await run(
      () => Api.i.call('POST', '/requests/${widget.requestId}/tip', body: <String, dynamic>{'points': tip}),
      done: '팁을 전했어요.',
    );
    Realtime.i.accountChanged(); // 내 포인트가 줄었으니 홈·내 정보의 포인트를 바로 갱신
  }

  Future<void> toggleFavorite(bool isFavorite) {
    return run(
      () => Api.i.call(isFavorite ? 'DELETE' : 'POST', '/requests/${widget.requestId}/favorite'),
      done: isFavorite ? '단골 도우미에서 뺐어요.' : '단골 도우미로 저장했어요.',
    );
  }

  Widget reviewBlock(Map<String, dynamic> review) {
    final mine = review['mine'] is Map ? asMap(review['mine']) : null;
    final received = review['received'] is Map ? asMap(review['received']) : null;
    final canReview = review['canReview'] == true;
    final days = (fb?['reviewDays'] as num?)?.toInt() ?? 14;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (canReview) ...[
          Text('상대에게 별점과 한 줄 후기를 남겨 보세요', style: TextStyle(fontSize: 13, color: AppColors.inkSoft)),
          const SizedBox(height: 8),
          StarPicker(value: rating, onChanged: (v) => setState(() => rating = v)),
          const SizedBox(height: 8),
          TextField(
            controller: comment,
            maxLength: 100,
            decoration: const InputDecoration(hintText: '한 줄 후기 (선택)', counterText: ''),
          ),
          const SizedBox(height: 8),
          SizedBox(
            width: double.infinity,
            child: FilledButton(
              onPressed: busy || rating < 1 ? null : sendReview,
              child: const Padding(padding: EdgeInsets.symmetric(vertical: 6), child: Text('후기 보내기')),
            ),
          ),
        ] else if (mine != null) ...[
          Text('내가 남긴 후기', style: TextStyle(fontSize: 12, color: AppColors.inkSoft, fontWeight: FontWeight.w700)),
          const SizedBox(height: 4),
          StarRow(rating: (mine['rating'] as num?) ?? 0),
          if (mine['comment'] != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text('${mine['comment']}')),
        ] else
          Text('후기는 완료 후 $days일 안에만 남길 수 있어요.', style: TextStyle(fontSize: 13, color: AppColors.inkSoft)),
        if (received != null) ...[
          const SizedBox(height: 12),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(color: AppColors.card2, borderRadius: BorderRadius.circular(kControlRadius)),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('상대가 남긴 후기', style: TextStyle(fontSize: 12, color: AppColors.inkSoft, fontWeight: FontWeight.w700)),
                const SizedBox(height: 4),
                StarRow(rating: (received['rating'] as num?) ?? 0),
                if (received['comment'] != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text('${received['comment']}')),
              ],
            ),
          ),
        ],
      ],
    );
  }

  Widget tipBlock(Map<String, dynamic> t) {
    final sent = t['sent'];
    final received = t['received'];
    if (t['role'] == 'requester') {
      if (sent is num) {
        return Text('팁 ${fmtP(sent)}P를 줬어요. 고마운 마음이 전해졌을 거예요.', style: const TextStyle(fontWeight: FontWeight.w600));
      }
      if (t['canTip'] != true) return const SizedBox.shrink();
      final options = t['options'] is List ? (t['options'] as List).whereType<num>().map((e) => e.toInt()).toList() : <int>[];
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('고마운 마음을 포인트로 전해 보세요 (내 포인트 ${fmtP(t['balance'])}P)', style: TextStyle(fontSize: 13, color: AppColors.inkSoft)),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 4,
            children: [
              for (final o in options)
                ChoiceChip(
                  label: Text('${fmtP(o)}P'),
                  selected: tip == o,
                  onSelected: (_) => setState(() => tip = tip == o ? 0 : o),
                ),
            ],
          ),
          const SizedBox(height: 8),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton(
              onPressed: busy || tip < 1 ? null : sendTip,
              child: const Padding(padding: EdgeInsets.symmetric(vertical: 6), child: Text('팁 주기')),
            ),
          ),
        ],
      );
    }
    if (received is num) {
      return Text('팁 ${fmtP(received)}P를 받았어요!', style: TextStyle(fontWeight: FontWeight.w700, color: AppColors.gold));
    }
    return const SizedBox.shrink();
  }

  Widget favoriteBlock(Map<String, dynamic> f) {
    final isFavorite = f['isFavorite'] == true;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: double.infinity,
          child: OutlinedButton.icon(
            onPressed: busy ? null : () => toggleFavorite(isFavorite),
            icon: Icon(isFavorite ? Icons.favorite : Icons.favorite_border, color: AppColors.danger),
            label: Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: Text(isFavorite ? '단골 도우미 해제' : '단골 도우미로 저장')),
          ),
        ),
        const SizedBox(height: 4),
        Text('새 요청을 올릴 때 단골 도우미에게 먼저 알릴 수 있어요.', style: TextStyle(fontSize: 12, color: AppColors.inkSoft)),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final f = fb;
    if (f == null) {
      if (error != null) return const SizedBox.shrink(); // 불러오지 못하면 조용히 숨긴다 (요청 상세 자체에는 영향 없음)
      return const SizedBox(height: 60, child: Center(child: CircularProgressIndicator()));
    }
    if (f['completed'] != true) return const SizedBox.shrink();
    final tipBox = f['tip'] is Map ? tipBlock(asMap(f['tip'])) : const SizedBox.shrink();
    final favBox = f['favorite'] is Map ? favoriteBlock(asMap(f['favorite'])) : const SizedBox.shrink();
    return RaisedCard(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text('도움은 어땠나요?', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
          const SizedBox(height: 10),
          reviewBlock(asMap(f['review'])),
          const SizedBox(height: 14),
          tipBox,
          if (f['favorite'] is Map) const SizedBox(height: 12),
          favBox,
        ],
      ),
    );
  }
}
