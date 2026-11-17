import 'package:flutter/material.dart';

import '../app_state.dart';
import '../theme.dart';
import 'animated_emoji.dart';
import 'ui.dart';

const Map<String, String> statusLabels = {
  'waiting': '대기 중',
  'accepted': '수락됨',
  'in_progress': '진행 중',
  'completed': '완료',
  'cancelled': '취소됨',
  'expired': '마감됨',
};

Color statusColor(BuildContext context, String status) {
  switch (status) {
    case 'waiting':
      return AppColors.coral;
    case 'accepted':
    case 'in_progress':
      return const Color(0xFFB7791F); // 진한 꿀색
    case 'completed':
      return AppColors.sage;
    default:
      return AppColors.inkSoft;
  }
}

/// 마감까지 남은 시간 문구
String remainingText(String? iso) {
  if (iso == null) return '';
  final t = DateTime.tryParse(iso);
  if (t == null) return '';
  final d = t.difference(DateTime.now());
  if (d.isNegative) return '마감됨';
  if (d.inMinutes < 60) return '${d.inMinutes}분 남음';
  if (d.inHours < 24) return '${d.inHours}시간 ${d.inMinutes % 60}분 남음';
  return '${d.inDays}일 남음';
}

String distanceText(Object? m) {
  if (m is! num) return '';
  if (m < 1000) return '${m.toInt()}m';
  return '${(m / 1000).toStringAsFixed(1)}km';
}

String clockText(String? iso) {
  final t = iso == null ? null : DateTime.tryParse(iso);
  if (t == null) return '-';
  final l = t.toLocal();
  String two(int n) => n.toString().padLeft(2, '0');
  return '${l.month}/${l.day} ${two(l.hour)}:${two(l.minute)}';
}

class StatusChip extends StatelessWidget {
  const StatusChip({super.key, required this.status});

  final String status;

  @override
  Widget build(BuildContext context) {
    final c = statusColor(context, status);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: c.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(statusLabels[status] ?? status, style: TextStyle(color: c, fontSize: 12, fontWeight: FontWeight.w800)),
    );
  }
}

/// 사용자 이름 (+ 프리미엄 이모티콘)
/// 천 단위 쉼표 (1234567 → 1,234,567)
String fmtNum(int n) {
  final s = n.abs().toString();
  final buf = StringBuffer();
  for (var i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 == 0) buf.write(',');
    buf.write(s[i]);
  }
  return n < 0 ? '-$buf' : buf.toString();
}

class RequestTile extends StatelessWidget {
  const RequestTile({super.key, required this.item, required this.onTap});

  final Map<String, dynamic> item;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final cat = asMap(item['category']);
    final rq = asMap(item['requester']);
    final status = (item['status'] ?? '').toString();
    final dist = distanceText(item['distanceM']);
    final rest = <String>[
      if (dist.isNotEmpty) dist,
      if (status == 'waiting') remainingText(item['expiresAt']?.toString()),
    ].where((e) => e.isNotEmpty).join('  ·  ');

    return Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(kRadius),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Pill('${cat['name'] ?? ''}'),
                  const Spacer(),
                  StatusChip(status: status),
                ],
              ),
              const SizedBox(height: 10),
              Text('${item['title'] ?? ''}', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
              const SizedBox(height: 8),
              Row(
                children: [
                  Expanded(
                    child: Text.rich(
                      TextSpan(children: [
                        ...nameSpans(rq, emojiSize: 13),
                        if (rest.isNotEmpty) TextSpan(text: '  ·  $rest'),
                      ]),
                      style: const TextStyle(fontSize: 12, color: AppColors.inkSoft),
                    ),
                  ),
                  Pill('+${item['rewardPoints'] ?? 0}P', color: const Color(0xFF8A5A00), background: AppColors.honeySoft),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
