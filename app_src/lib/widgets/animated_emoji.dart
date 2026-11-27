import 'dart:math' as math;

import 'package:flutter/material.dart';

/// 이모지 문자열 → 앱에 들어 있는 움짤 파일 경로 (Noto 파일 이름 규칙: 코드포인트 16진수를 '_' 로 연결)
String emojiAsset(String emoji) => 'assets/emoji/${emoji.runes.map((r) => r.toRadixString(16)).join('_')}.webp';

/// 프리미엄 회원 이름 옆에 붙는 움직이는 이모티콘.
///  - 앱에 움짤 파일이 있으면 실제로 움직이는 이모지(Google Noto Emoji Animation)를 보여 준다.
///  - 파일이 없으면(예전 값 등) 글자 이모지가 통통 튀며 살짝 커졌다 작아진다.
///  - 기기의 "동작 줄이기" 설정이 켜져 있으면 움직이지 않는 글자 이모지로 보여 준다.
class AnimatedEmoji extends StatelessWidget {
  const AnimatedEmoji(this.emoji, {super.key, this.size = 16});

  final String emoji;
  final double size;

  @override
  Widget build(BuildContext context) {
    final still = Text(emoji, style: TextStyle(fontSize: size, height: 1));
    if (MediaQuery.of(context).disableAnimations) return still;
    // 글자 이모지는 글꼴 여백 때문에 실제 그림이 글자 크기보다 작아 보여서, 움짤을 조금 크게 그린다
    final box = size * 1.25;
    return SizedBox(
      width: box,
      height: box,
      child: Image.asset(
        emojiAsset(emoji),
        width: box,
        height: box,
        filterQuality: FilterQuality.medium,
        gaplessPlayback: true,
        errorBuilder: (context, error, stack) => Center(child: _BouncyEmoji(emoji, size: size)),
      ),
    );
  }
}

/// 움짤 파일이 없을 때: 글자 이모지가 통통 튀며 살짝 커졌다 작아진다
class _BouncyEmoji extends StatefulWidget {
  const _BouncyEmoji(this.emoji, {required this.size});

  final String emoji;
  final double size;

  @override
  State<_BouncyEmoji> createState() => _BouncyEmojiState();
}

class _BouncyEmojiState extends State<_BouncyEmoji> with SingleTickerProviderStateMixin {
  late final AnimationController ctrl = AnimationController(vsync: this, duration: const Duration(milliseconds: 900))
    ..repeat(reverse: true);

  @override
  void dispose() {
    ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final text = Text(widget.emoji, style: TextStyle(fontSize: widget.size, height: 1));
    final curve = CurvedAnimation(parent: ctrl, curve: Curves.easeInOut);
    return AnimatedBuilder(
      animation: curve,
      child: text,
      builder: (context, child) {
        final t = curve.value; // 0 → 1 → 0
        return Transform.translate(
          offset: Offset(0, -widget.size * 0.25 * t),
          child: Transform.rotate(
            angle: math.sin(t * math.pi) * 0.18,
            child: Transform.scale(scale: 1 + 0.18 * t, child: child),
          ),
        );
      },
    );
  }
}

/// 닉네임 + (프리미엄이면) 움직이는 이모티콘. user 는 {nickname, emoji} 를 가진 서버 응답.
List<InlineSpan> nameSpans(Map<String, dynamic> user, {double emojiSize = 15}) {
  final e = user['emoji'];
  return [
    TextSpan(text: '${user['nickname'] ?? ''}'),
    if (e is String && e.isNotEmpty) ...[
      const TextSpan(text: ' '),
      WidgetSpan(alignment: PlaceholderAlignment.middle, child: AnimatedEmoji(e, size: emojiSize)),
    ],
  ];
}
