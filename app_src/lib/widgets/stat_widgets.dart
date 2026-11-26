import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';
import 'ui.dart';

/// "34초" / "5분" 처럼 짧게
String secText(Object? s) {
  if (s is! num) return '-';
  final n = s.toInt();
  if (n < 60) return '$n초';
  return '${(n / 60).round()}분';
}

String minText(Object? m) {
  if (m is! num) return '-';
  final n = m.toInt();
  if (n < 60) return '$n분';
  return '${n ~/ 60}시간 ${n % 60}분';
}

/// 평균 별점 표기: {average: 4.8, count: 5} → "★ 4.8 (5개)", 후기가 없으면 "아직 후기 없음"
String ratingText(Object? rating) {
  final r = asMap(rating);
  final avg = r['average'];
  final n = (r['count'] as num?)?.toInt() ?? 0;
  if (avg is! num || n == 0) return '아직 후기 없음';
  return '★ ${avg.toStringAsFixed(1)} ($n개)';
}

/// 최근 결과 점들: H(완료) 는 초록, M(놓침) 은 빨강
class RecentDots extends StatelessWidget {
  const RecentDots({super.key, required this.recent, this.size = 10});

  final List<dynamic> recent;
  final double size;

  @override
  Widget build(BuildContext context) {
    if (recent.isEmpty) return Text('아직 기록이 없어요', style: TextStyle(color: AppColors.inkSoft, fontSize: 12));
    return Wrap(
      spacing: 5,
      runSpacing: 5,
      children: [
        for (final r in recent)
          Container(
            width: size,
            height: size,
            decoration: BoxDecoration(
              color: r == 'H' ? AppColors.ok : AppColors.danger.withValues(alpha: 0.75),
              shape: BoxShape.circle,
            ),
          ),
      ],
    );
  }
}

/// 요청자가 보는 "이 도우미의 성공률" 한 줄 카드 (요청 상세 / 수락 확인 팝업)
class HelperStatsInline extends StatefulWidget {
  const HelperStatsInline({super.key, required this.requestId});

  final int requestId;

  @override
  State<HelperStatsInline> createState() => _HelperStatsInlineState();
}

class _HelperStatsInlineState extends State<HelperStatsInline> {
  Map<String, dynamic>? stats;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final res = await Api.i.call('GET', '/requests/${widget.requestId}/helper-stats');
      if (!mounted) return;
      setState(() => stats = asMap(res['stats']));
    } on ApiException {
      // 성공률을 못 불러와도 수락/거절에는 영향이 없다
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = stats;
    if (s == null) return const SizedBox.shrink();
    final attempts = (s['attempts'] as num?)?.toInt() ?? 0;
    final hits = (s['hits'] as num?)?.toInt() ?? 0;
    final recent = s['recent'] is List ? s['recent'] as List : <dynamic>[];
    final line = attempts == 0
        ? '첫 도움이에요'
        : '$attempts건 수락 중 $hits건 완료 · 평균 ${secText(s['avgAcceptSec'])} 만에 수락';
    return Container(
      margin: const EdgeInsets.only(top: Gap.md),
      padding: const EdgeInsets.all(Gap.lg),
      decoration: BoxDecoration(
        color: AppColors.card2,
        borderRadius: BorderRadius.circular(kControlRadius),
      ),
      child: Row(
        children: [
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('도우미 성공률', style: TextStyle(fontSize: AppType.micro, color: AppColors.inkSoft, fontWeight: FontWeight.w500)),
              const SizedBox(height: 2),
              Text(percentText(s['average'] as num?),
                  style: TextStyle(fontSize: 26, fontWeight: FontWeight.w700, color: AppColors.accent, letterSpacing: -0.5)),
            ],
          ),
          const SizedBox(width: 16),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(line, style: const TextStyle(fontSize: AppType.caption, fontWeight: FontWeight.w500)),
                const SizedBox(height: 6),
                RecentDots(recent: recent, size: 9),
                const SizedBox(height: 6),
                Text(ratingText(s['rating']), style: TextStyle(fontSize: AppType.micro, color: AppColors.gold, fontWeight: FontWeight.w600)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// 내 정보의 "내 도우미 성공률" 큰 카드: 동그란 게이지 + 수락/완료/못 함/진행 숫자
class SuccessCard extends StatelessWidget {
  const SuccessCard({super.key, required this.stats});

  final Map<String, dynamic>? stats;

  Widget mini(String label, Object? value, Color color) {
    return Expanded(
      child: Column(
        children: [
          Text('${value ?? 0}',
              style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w700,
                  color: value is num && value > 0 ? color : AppColors.ink,
                  letterSpacing: -0.4)),
          const SizedBox(height: 2),
          Text(label, style: TextStyle(fontSize: AppType.micro, color: AppColors.inkSoft, fontWeight: FontWeight.w500)),
        ],
      ),
    );
  }

  Widget ring(num? average) {
    final v = average == null ? 0.0 : average.toDouble().clamp(0.0, 1.0);
    return SizedBox(
      width: 96,
      height: 96,
      child: Stack(
        alignment: Alignment.center,
        children: [
          SizedBox(
            width: 86,
            height: 86,
            child: CircularProgressIndicator(
              value: 1,
              strokeWidth: 8,
              color: AppColors.card2,
            ),
          ),
          SizedBox(
            width: 86,
            height: 86,
            child: CircularProgressIndicator(
              value: v,
              strokeWidth: 8,
              strokeCap: StrokeCap.round,
              color: AppColors.accent,
              backgroundColor: Colors.transparent,
            ),
          ),
          Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(percentText(average),
                  style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700, color: AppColors.ink, height: 1, letterSpacing: -0.5)),
              const SizedBox(height: 4),
              Text('성공률', style: TextStyle(fontSize: 11, color: AppColors.inkSoft, fontWeight: FontWeight.w500)),
            ],
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = stats;
    return RaisedCard(
      child: s == null
          ? const SizedBox(height: 96, child: Center(child: CircularProgressIndicator()))
          : Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Text('내 도우미 성공률', style: TextStyle(fontWeight: FontWeight.w700, fontSize: AppType.title)),
                    const Spacer(),
                    Pill('이번 주 ${s['weekHits'] ?? 0}건', color: AppColors.ok, background: AppColors.okSoft),
                  ],
                ),
                const SizedBox(height: 4),
                Text('수락한 도움 중 끝까지 완료한 비율이에요', style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft)),
                const SizedBox(height: Gap.xl),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    ring(s['average'] as num?),
                    const SizedBox(width: 12),
                    mini('수락', s['attempts'], AppColors.ink),
                    mini('완료', s['hits'], AppColors.ok),
                    mini('못 함', s['misses'], AppColors.danger),
                    mini('진행', s['pending'], AppColors.live),
                  ],
                ),
                const SizedBox(height: 16),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(Gap.lg),
                  decoration: BoxDecoration(color: AppColors.card2, borderRadius: BorderRadius.circular(kControlRadius)),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('최근 결과 (왼쪽이 최근)', style: TextStyle(fontSize: AppType.micro, color: AppColors.inkSoft, fontWeight: FontWeight.w500)),
                      const SizedBox(height: 8),
                      RecentDots(recent: s['recent'] is List ? s['recent'] as List : <dynamic>[], size: 12),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(child: _kv('평균 수락 시간', secText(s['avgAcceptSec']))),
                    Expanded(child: _kv('평균 완료 시간', minText(s['avgDoneMin']))),
                    Expanded(child: _kv('받은 포인트', '${fmtP(s['pointsEarned'])}P')),
                  ],
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(child: _kv('받은 별점', ratingText(s['rating']))),
                  ],
                ),
              ],
            ),
    );
  }

  Widget _kv(String k, String v) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(k, style: TextStyle(fontSize: AppType.micro, color: AppColors.inkSoft)),
        const SizedBox(height: 4),
        Text(v, style: const TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w600)),
      ],
    );
  }
}

String fmtP(Object? v) {
  final n = v is num ? v.toInt() : int.tryParse('$v') ?? 0;
  final s = n.abs().toString();
  final buf = StringBuffer();
  for (var i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 == 0) buf.write(',');
    buf.write(s[i]);
  }
  return n < 0 ? '-$buf' : buf.toString();
}

IconData badgeIcon(String? key) {
  switch (key) {
    case 'star':
      return Icons.star_rounded;
    case 'handshake':
      return Icons.handshake_outlined;
    case 'trophy':
      return Icons.emoji_events_rounded;
    case 'bolt':
      return Icons.bolt_rounded;
    case 'target':
      return Icons.gps_fixed_rounded;
    case 'moon':
      return Icons.nightlight_round;
    case 'calendar':
      return Icons.event_available_rounded;
    case 'heart':
      return Icons.favorite_rounded;
    default:
      return Icons.military_tech_rounded;
  }
}

/// 업적 배지 모음: 얻은 배지는 금색, 아직이면 흐리게 + 진행도(3/10)
class BadgeGrid extends StatelessWidget {
  const BadgeGrid({super.key, required this.badges});

  final List<dynamic> badges;

  void _detail(BuildContext context, Map<String, dynamic> b) {
    final earned = b['earned'] == true;
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Row(
          children: [
            Icon(badgeIcon(b['icon'] as String?), color: earned ? AppColors.gold : AppColors.inkSoft),
            const SizedBox(width: 8),
            Expanded(child: Text('${b['name'] ?? ''}')),
          ],
        ),
        content: Text('${b['desc'] ?? ''}\n\n${earned ? '획득했어요! 🎉' : '진행도 ${b['progress'] ?? 0} / ${b['target'] ?? 0}'}'),
        actions: [TextButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('확인'))],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (badges.isEmpty) return const SizedBox.shrink();
    return LayoutBuilder(
      builder: (context, c) {
        final cols = c.maxWidth >= 520 ? 4 : 3;
        const gap = Gap.sm;
        final w = (c.maxWidth - gap * (cols - 1)) / cols;
        return Wrap(
          spacing: gap,
          runSpacing: gap,
          children: [
            for (final raw in badges)
              SizedBox(
                width: w,
                child: _tile(context, asMap(raw)),
              ),
          ],
        );
      },
    );
  }

  Widget _tile(BuildContext context, Map<String, dynamic> b) {
    final earned = b['earned'] == true;
    final progress = (b['progress'] as num?)?.toInt() ?? 0;
    final target = (b['target'] as num?)?.toInt() ?? 1;
    final r = BorderRadius.circular(kRadius);
    return Container(
      decoration: BoxDecoration(color: AppColors.card, borderRadius: r),
      child: Material(
        type: MaterialType.transparency,
        borderRadius: r,
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => _detail(context, b),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(8, 16, 8, 14),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(
                    color: earned ? AppColors.goldSoft : AppColors.card2,
                    shape: BoxShape.circle,
                  ),
                  child: Icon(
                    badgeIcon(b['icon'] as String?),
                    size: 24,
                    color: earned ? AppColors.gold : AppColors.inkMute,
                  ),
                ),
                const SizedBox(height: Gap.sm),
                Text(
                  '${b['name'] ?? ''}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: AppType.caption, fontWeight: FontWeight.w600, color: earned ? AppColors.ink : AppColors.inkSoft),
                ),
                const SizedBox(height: 2),
                Text(
                  earned ? '획득' : '$progress/$target',
                  style: TextStyle(fontSize: 11, color: earned ? AppColors.gold : AppColors.inkMute, fontWeight: FontWeight.w600),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
