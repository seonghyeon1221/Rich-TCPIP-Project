import 'dart:math' as math;

import 'package:flutter/material.dart';

/// 프리미엄 회원 이름 옆에 붙는 움직이는 이모티콘 (통통 튀며 살짝 커졌다 작아진다).
/// 기기의 "동작 줄이기" 설정이 켜져 있으면 움직이지 않는다.
class AnimatedEmoji extends StatefulWidget {
  const AnimatedEmoji(this.emoji, {super.key, this.size = 16});

  final String emoji;
  final double size;

  @override
  State<AnimatedEmoji> createState() => _AnimatedEmojiState();
}

class _AnimatedEmojiState extends State<AnimatedEmoji> with SingleTickerProviderStateMixin {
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
    if (MediaQuery.of(context).disableAnimations) return text;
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
