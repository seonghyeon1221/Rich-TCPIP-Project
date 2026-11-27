import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';
import 'animated_emoji.dart';
import 'stat_widgets.dart';
import 'ui.dart';

/// 같은 그룹 멤버의 간략 프로필을 아래에서 올라오는 창으로 보여 준다 (닉네임/아바타를 누르면).
/// 도우미 성공률, 받은 평균 별점, 얻은 업적 배지를 보여 준다. 다른 그룹이거나 차단 관계면 "볼 수 없어요" 안내.
Future<void> showMemberProfile(BuildContext context, String nickname) {
  if (nickname.trim().isEmpty) return Future.value();
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    backgroundColor: AppColors.bg,
    builder: (_) => _MemberProfileSheet(nickname: nickname.trim()),
  );
}

/// 닉네임을 누를 수 있게 감싸는 작은 도우미 위젯 (요청 상세·채팅·랭킹에서 쓴다)
class MemberTap extends StatelessWidget {
  const MemberTap({super.key, required this.nickname, required this.child});

  final String nickname;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    if (nickname.isEmpty || nickname == '탈퇴회원') return child;
    return InkWell(
      borderRadius: BorderRadius.circular(kControlRadius),
      onTap: () => showMemberProfile(context, nickname),
      child: child,
    );
  }
}

class _MemberProfileSheet extends StatefulWidget {
  const _MemberProfileSheet({required this.nickname});

  final String nickname;

  @override
  State<_MemberProfileSheet> createState() => _MemberProfileSheetState();
}

class _MemberProfileSheetState extends State<_MemberProfileSheet> {
  Map<String, dynamic>? profile;
  String? error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final res = await Api.i.call('GET', '/groups/profile', query: {'nickname': widget.nickname});
      if (!mounted) return;
      setState(() => profile = asMap(res['profile']));
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => error = e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = profile;
    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.8),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(Gap.page, 0, Gap.page, Gap.xl),
          child: error != null
              ? Padding(
                  padding: const EdgeInsets.symmetric(vertical: 40),
                  child: Center(child: Text(error!, textAlign: TextAlign.center, style: TextStyle(color: AppColors.inkSoft))),
                )
              : p == null
                  ? const SizedBox(height: 200, child: Center(child: CircularProgressIndicator()))
                  : _content(p),
        ),
      ),
    );
  }

  Widget _content(Map<String, dynamic> p) {
    final s = asMap(p['stats']);
    final badges = p['badges'] is List ? p['badges'] as List : <dynamic>[];
    final attempts = (s['attempts'] as num?)?.toInt() ?? 0;
    final hits = (s['hits'] as num?)?.toInt() ?? 0;
    final recent = s['recent'] is List ? s['recent'] as List : <dynamic>[];
    final tier = p['tier'];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // 머리: 아바타 + 닉네임(+움직이는 이모티콘) + 등급
        Row(
          children: [
            Avatar(name: '${p['nickname'] ?? ''}', size: 64, emoji: p['emoji'] as String?, photoUrl: p['avatarUrl'] as String?), // 프리미엄이면 큰 움짤
            const SizedBox(width: Gap.lg),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text.rich(
                    TextSpan(children: [
                      ...nameSpans(p, emojiSize: 20),
                      if (p['isMe'] == true)
                        TextSpan(text: '  나', style: TextStyle(color: AppColors.accent, fontSize: AppType.caption, fontWeight: FontWeight.w600)),
                    ]),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: AppType.title, fontWeight: FontWeight.w700),
                  ),
                  if (tier is String && tier.isNotEmpty) ...[
                    const SizedBox(height: 4),
                    Text('$tier 등급', style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft)),
                  ],
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: Gap.xl),

        // 도우미 성공률 + 별점
        RaisedCard(
          child: Row(
            children: [
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('도우미 성공률', style: TextStyle(fontSize: AppType.micro, color: AppColors.inkSoft, fontWeight: FontWeight.w500)),
                  const SizedBox(height: 2),
                  Text(percentText(s['average'] as num?),
                      style: TextStyle(fontSize: 30, fontWeight: FontWeight.w700, color: AppColors.accent, letterSpacing: -0.5)),
                ],
              ),
              const SizedBox(width: 16),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      attempts == 0 ? '아직 도와준 기록이 없어요' : '$attempts건 수락 중 $hits건 완료 · 평균 ${secText(s['avgAcceptSec'])} 만에 수락',
                      style: const TextStyle(fontSize: AppType.caption, fontWeight: FontWeight.w500),
                    ),
                    const SizedBox(height: 6),
                    RecentDots(recent: recent, size: 9),
                    const SizedBox(height: 6),
                    Text(ratingText(s['rating']), style: TextStyle(fontSize: AppType.caption, color: AppColors.gold, fontWeight: FontWeight.w600)),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: Gap.xl),

        // 얻은 업적 배지
        Text('업적 배지 ${badges.length}개', style: const TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w700)),
        const SizedBox(height: Gap.md),
        if (badges.isEmpty)
          Text('아직 얻은 배지가 없어요', style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft))
        else
          BadgeGrid(badges: badges),
      ],
    );
  }
}
