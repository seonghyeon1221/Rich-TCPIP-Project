import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';
import '../widgets/animated_emoji.dart';
import '../widgets/member_profile.dart';
import '../widgets/stat_widgets.dart';
import '../widgets/ui.dart';

/// 단골 도우미: 도움을 받은 뒤 "단골 도우미로 저장"한 사람. 새 요청을 올릴 때 먼저 알릴 수 있다.
class FavoritesScreen extends StatefulWidget {
  const FavoritesScreen({super.key});

  @override
  State<FavoritesScreen> createState() => _FavoritesScreenState();
}

class _FavoritesScreenState extends State<FavoritesScreen> {
  List<Map<String, dynamic>>? items;
  int max = 20;
  String? error;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final res = await Api.i.call('GET', '/favorites');
      if (!mounted) return;
      final raw = res['items'];
      setState(() {
        items = raw is List ? raw.map((e) => asMap(e)).toList() : [];
        max = (res['max'] as num?)?.toInt() ?? 20;
        error = null;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => error = e.message);
    }
  }

  Future<void> remove(Map<String, dynamic> f) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        content: Text("'${f['nickname']}' 님을 단골 도우미에서 뺄까요?"),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('아니오')),
          FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('빼기')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    try {
      await Api.i.call('DELETE', '/favorites/${f['id']}');
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    }
    await load();
  }

  Widget tile(Map<String, dynamic> f) {
    final stats = asMap(f['stats']);
    final active = f['active'] == true;
    final attempts = (stats['attempts'] as num?)?.toInt() ?? 0;
    return RaisedCard(
      padding: const EdgeInsets.all(Gap.lg),
      child: Row(
        children: [
          GlowIcon(icon: Icons.favorite_rounded, size: 40, color: AppColors.danger),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Flexible(
                      child: MemberTap(
                        nickname: '${f['nickname'] ?? ''}',
                        child: Text.rich(
                          TextSpan(children: nameSpans(f)),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                        ),
                      ),
                    ),
                    if (!active) ...[
                      const SizedBox(width: 8),
                      Pill('지금 이 Wi-Fi 그룹에 없어요', color: AppColors.inkSoft, background: AppColors.card2),
                    ],
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  attempts == 0
                      ? '아직 기록이 없어요'
                      : '성공률 ${percentText(stats['average'] as num?)} · ${ratingText(stats['rating'])}',
                  style: TextStyle(fontSize: 13, color: AppColors.inkSoft),
                ),
              ],
            ),
          ),
          IconButton(tooltip: '빼기', icon: Icon(Icons.close, color: AppColors.inkSoft), onPressed: () => remove(f)),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final list = items;
    return Scaffold(
      appBar: AppBar(title: const Text('단골 도우미')),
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
                      Text(
                        '도움이 끝난 요청 화면에서 "단골 도우미로 저장"을 누르면 여기에 모여요. 새 요청을 올릴 때 "단골에게 먼저 알리기"를 켜면 단골에게 먼저 알림이 가요. (최대 $max명)',
                        style: TextStyle(fontSize: 13, color: AppColors.inkSoft, height: 1.45),
                      ),
                      const SizedBox(height: 12),
                      if (list.isEmpty)
                        const EmptyState(icon: Icons.favorite_border, title: '아직 단골 도우미가 없어요', subtitle: '고마운 도우미를 단골로 저장해 보세요.')
                      else
                        for (final f in list) tile(f),
                    ],
                  ),
                ),
    );
  }
}
