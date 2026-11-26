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
      return AppColors.accent;
    case 'accepted':
      return AppColors.gold;
    case 'in_progress':
      return AppColors.live;
    case 'completed':
      return AppColors.ok;
    default:
      return AppColors.inkSoft;
  }
}

Color statusBackground(String status) {
  switch (status) {
    case 'waiting':
      return AppColors.accentSoft;
    case 'accepted':
      return AppColors.goldSoft;
    case 'in_progress':
      return AppColors.liveSoft;
    case 'completed':
      return AppColors.okSoft;
    default:
      return AppColors.card2;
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
    return StatePill(
      statusLabels[status] ?? status,
      color: statusColor(context, status),
      background: statusBackground(status),
      dot: status == 'in_progress', // 진행 중에는 빨간 점 (LIVE 느낌)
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
  const RequestTile({super.key, required this.item, required this.onTap, this.selected = false});

  final Map<String, dynamic> item;
  final VoidCallback onTap;
  final bool selected; // 넓은 화면에서 오른쪽에 열려 있는 요청 표시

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
    final unread = ((item['chatUnread'] as num?) ?? 0).toInt();

    return RaisedCard(
      selected: selected,
      onTap: onTap,
      padding: const EdgeInsets.all(Gap.xl),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Pill('${cat['name'] ?? ''}', color: AppColors.inkSoft, background: AppColors.card2),
                    const SizedBox(width: 6),
                    StatusChip(status: status),
                    if (unread > 0) ...[
                      const SizedBox(width: 6),
                      Pill('채팅 $unread', color: AppColors.live, background: AppColors.liveSoft),
                    ],
                  ],
                ),
                const SizedBox(height: Gap.md),
                Text(
                  '${item['title'] ?? ''}',
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: AppType.title, fontWeight: FontWeight.w600, height: 1.35, letterSpacing: -0.3),
                ),
                const SizedBox(height: 6),
                Row(
                  children: [
                    Avatar(name: '${rq['nickname'] ?? ''}', size: 20),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text.rich(
                        TextSpan(children: [
                          ...nameSpans(rq, emojiSize: 13),
                          if (rest.isNotEmpty) TextSpan(text: '  ·  $rest'),
                        ]),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(width: Gap.md),
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Text('+${item['rewardPoints'] ?? 0}P',
                style: TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w700, color: AppColors.gold, letterSpacing: -0.2)),
          ),
        ],
      ),
    );
  }
}
