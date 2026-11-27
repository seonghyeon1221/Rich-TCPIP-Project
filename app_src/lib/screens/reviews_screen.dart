import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';
import '../widgets/feedback_card.dart';
import '../widgets/request_widgets.dart';
import '../widgets/stat_widgets.dart';
import '../widgets/ui.dart';

/// 받은 후기: 평균 별점 + 후기 목록. 후기는 나에게만 보이고 누가 썼는지는 알려 주지 않는다.
class ReviewsScreen extends StatefulWidget {
  const ReviewsScreen({super.key});

  @override
  State<ReviewsScreen> createState() => _ReviewsScreenState();
}

class _ReviewsScreenState extends State<ReviewsScreen> {
  Map<String, dynamic>? rating;
  List<Map<String, dynamic>>? items;
  String? error;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final res = await Api.i.call('GET', '/me/reviews');
      if (!mounted) return;
      final raw = res['items'];
      setState(() {
        rating = asMap(res['rating']);
        items = raw is List ? raw.map((e) => asMap(e)).toList() : [];
        error = null;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => error = e.message);
    }
  }

  Widget tile(Map<String, dynamic> r) {
    final comment = r['comment'];
    return RaisedCard(
      padding: const EdgeInsets.all(Gap.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              StarRow(rating: (r['rating'] as num?) ?? 0),
              const SizedBox(width: 8),
              Pill('${r['category'] ?? ''}'),
              const Spacer(),
              Text(r['role'] == 'helper' ? '도우미로 받음' : '요청자로 받음', style: TextStyle(fontSize: 12, color: AppColors.inkSoft)),
            ],
          ),
          if (comment != null) ...[
            const SizedBox(height: 8),
            Text('$comment', style: const TextStyle(height: 1.4)),
          ],
          const SizedBox(height: 6),
          Text(clockText('${r['createdAt'] ?? ''}'), style: TextStyle(fontSize: 12, color: AppColors.inkSoft)),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final list = items;
    return Scaffold(
      appBar: AppBar(title: const Text('받은 후기')),
      body: error != null
          ? Center(
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Text(error!),
                TextButton(onPressed: load, child: const Text('다시 시도')),
              ]),
            )
          : list == null
              ? const Center(child: CircularProgressIndicator())
              : RefreshIndicator(
                  onRefresh: load,
                  child: ListView(
                    physics: const AlwaysScrollableScrollPhysics(),
                    padding: const EdgeInsets.all(Gap.lg),
                    children: [
                      RaisedCard(
                        padding: const EdgeInsets.all(18),
                        child: Row(
                          children: [
                            GlowIcon(icon: Icons.star_rounded, size: 48, color: AppColors.gold),
                            const SizedBox(width: 14),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text('받은 평균 별점 (도와주고 + 도움 받고)', style: TextStyle(fontSize: 12, color: AppColors.inkSoft, fontWeight: FontWeight.w700)),
                                  const SizedBox(height: 2),
                                  Text(ratingText(rating), style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                      if (list.isEmpty)
                        const EmptyState(icon: Icons.rate_review_outlined, title: '아직 받은 후기가 없어요', subtitle: '도움이 끝나면 서로 후기를 남길 수 있어요.')
                      else
                        for (final r in list) tile(r),
                    ],
                  ),
                ),
    );
  }
}
