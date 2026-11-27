import 'package:flutter/material.dart';

import '../services/store.dart';
import '../theme.dart';
import 'animated_emoji.dart';

/// 둥근 연한 배경 위의 큰 아이콘 (시작/그룹 가입/오류 화면의 대표 그림)
/// color / background 를 안 주면 지금 모드(라이트/다크)의 포인트 색을 쓴다.
class HeroIcon extends StatelessWidget {
  const HeroIcon({super.key, required this.icon, this.size = 96, this.color, this.background});

  final IconData icon;
  final double size;
  final Color? color;
  final Color? background;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(color: background ?? AppColors.accentSoft, shape: BoxShape.circle),
        child: Icon(icon, size: size * 0.5, color: color ?? AppColors.accent),
      ),
    );
  }
}

/// 목록이 비었을 때
class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.icon, required this.title, this.subtitle});

  final IconData icon;
  final String title;
  final String? subtitle;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 48, horizontal: 24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          HeroIcon(icon: icon, size: 64, color: AppColors.inkMute, background: AppColors.card2),
          const SizedBox(height: 16),
          Text(title, textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600)),
          if (subtitle != null) ...[
            const SizedBox(height: 6),
            Text(subtitle!, textAlign: TextAlign.center, style: TextStyle(color: AppColors.inkSoft, fontSize: AppType.sub, height: 1.5)),
          ],
        ],
      ),
    );
  }
}

/// 작은 알약 모양 라벨 (카테고리, 포인트, 등급 등)
class Pill extends StatelessWidget {
  const Pill(this.text, {super.key, this.color, this.background, this.icon});

  final String text;
  final Color? color;
  final Color? background;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final fg = color ?? AppColors.accent;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(color: background ?? AppColors.accentSoft, borderRadius: BorderRadius.circular(6)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[Icon(icon, size: 13, color: fg), const SizedBox(width: 4)],
          Text(text, style: TextStyle(color: fg, fontSize: AppType.micro, fontWeight: FontWeight.w600, height: 1.2, letterSpacing: 0)),
        ],
      ),
    );
  }
}

/// 상태 알약: [● 진행] 처럼 점이 붙은 빨강 "LIVE" 느낌부터 완료/대기까지 한 모양으로 통일
class StatePill extends StatelessWidget {
  const StatePill(this.text, {super.key, required this.color, required this.background, this.dot = false});

  final String text;
  final Color color;
  final Color background;
  final bool dot;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(color: background, borderRadius: BorderRadius.circular(6)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (dot) ...[
            Container(width: 6, height: 6, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
            const SizedBox(width: 5),
          ],
          Text(text, style: TextStyle(color: color, fontSize: AppType.micro, fontWeight: FontWeight.w600, height: 1.2, letterSpacing: 0)),
        ],
      ),
    );
  }
}

/// 면(카드): 흰 바탕, 그림자·테두리 없음. 회색 화면 배경 위에서 면 자체로 구역이 나뉜다.
/// onTap 이 있으면 누를 수 있다. selected 면 포인트 색 테두리, tint 를 주면 그 색 바탕.
/// (이름은 예전 "입체감" 카드에서 왔지만 지금은 평평하다)
class RaisedCard extends StatefulWidget {
  const RaisedCard({
    super.key,
    required this.child,
    this.onTap,
    this.padding = const EdgeInsets.all(Gap.xl),
    this.margin = const EdgeInsets.only(bottom: Gap.md),
    this.selected = false,
    this.tint,
    this.radius = kRadius,
  });

  final Widget child;
  final VoidCallback? onTap;
  final EdgeInsetsGeometry padding;
  final EdgeInsetsGeometry margin;
  final bool selected;
  final Color? tint;
  final double radius;

  @override
  State<RaisedCard> createState() => _RaisedCardState();
}

class _RaisedCardState extends State<RaisedCard> {
  bool pressed = false;

  void _press(bool v) {
    if (widget.onTap == null || pressed == v) return;
    setState(() => pressed = v);
  }

  @override
  Widget build(BuildContext context) {
    final r = BorderRadius.circular(widget.radius);
    // 누르는 동안 살짝 작아지는 반응 (토스/메타 공통의 손맛)
    return AnimatedScale(
      scale: pressed ? 0.98 : 1,
      duration: const Duration(milliseconds: 120),
      curve: Curves.easeOut,
      child: Container(
        margin: widget.margin,
        decoration: BoxDecoration(
          color: widget.tint ?? AppColors.card,
          borderRadius: r,
          border: widget.selected ? Border.all(color: AppColors.accent, width: 1.5) : null,
        ),
        child: Material(
          type: MaterialType.transparency,
          borderRadius: r,
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: widget.onTap,
            onTapDown: (_) => _press(true),
            onTapUp: (_) => _press(false),
            onTapCancel: () => _press(false),
            child: Padding(padding: widget.padding, child: widget.child),
          ),
        ),
      ),
    );
  }
}

/// 이름 첫 글자 동그라미 프로필 (사람이 보이는 화면을 만든다). 색은 이름으로 정해져 늘 같다.
/// 서버가 준 사진 경로(/avatars/…)를 전체 주소로
String? fullAvatarUrl(Object? path) {
  if (path is! String || path.isEmpty) return null;
  if (path.startsWith('http')) return path;
  return '${Store.serverUrl.trim().replaceAll(RegExp(r'/+$'), '')}$path';
}

/// 동그란 프로필.
///  - 프로필 사진(photoUrl)이 있으면 사진, 프리미엄 이모티콘이 있으면 사진 오른쪽 아래에 작은 움짤
///  - 사진이 없으면 프리미엄 이모티콘(큰 움짤) → 그것도 없으면 닉네임 첫 글자
class Avatar extends StatelessWidget {
  const Avatar({super.key, required this.name, this.size = 36, this.emoji, this.photoUrl});

  final String name;
  final double size;
  final String? emoji;
  final String? photoUrl; // 서버 경로(/avatars/…) 또는 전체 주소

  static const _hues = [Color(0xFF3182F6), Color(0xFF03B26C), Color(0xFFF08C00), Color(0xFF8B5CF6), Color(0xFFF04452), Color(0xFF0BA5EC)];

  @override
  Widget build(BuildContext context) {
    final t = name.trim();
    final initial = t.isEmpty ? '?' : String.fromCharCode(t.runes.first);
    final c = _hues[t.runes.fold<int>(0, (a, b) => a + b) % _hues.length];
    final hasEmoji = emoji != null && emoji!.isNotEmpty;
    final letter = Text(initial, style: TextStyle(color: c, fontSize: size * 0.42, fontWeight: FontWeight.w700, height: 1));
    final url = fullAvatarUrl(photoUrl);
    final circle = Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(color: c.withValues(alpha: AppColors.dark ? 0.24 : 0.14), shape: BoxShape.circle),
      child: url != null
          ? Image.network(url, width: size, height: size, fit: BoxFit.cover, gaplessPlayback: true,
              errorBuilder: (context, error, stack) => hasEmoji ? AnimatedEmoji(emoji!, size: size * 0.55) : letter)
          : hasEmoji
              ? AnimatedEmoji(emoji!, size: size * 0.55)
              : letter,
    );
    if (url == null || !hasEmoji) return circle;
    // 사진 + 프리미엄 움짤: 사진 오른쪽 아래에 작게
    return SizedBox(
      width: size,
      height: size,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          circle,
          Positioned(
            right: -size * 0.08,
            bottom: -size * 0.08,
            child: Container(
              padding: EdgeInsets.all(size * 0.03),
              decoration: BoxDecoration(color: AppColors.card, shape: BoxShape.circle),
              child: AnimatedEmoji(emoji!, size: size * 0.3),
            ),
          ),
        ],
      ),
    );
  }
}

/// "지금 접속 중" 초록 점 (천천히 숨 쉬듯 깜빡인다)
class OnlineDot extends StatefulWidget {
  const OnlineDot({super.key, this.size = 8});

  final double size;

  @override
  State<OnlineDot> createState() => _OnlineDotState();
}

class _OnlineDotState extends State<OnlineDot> with SingleTickerProviderStateMixin {
  late final AnimationController c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1600))..repeat();

  @override
  void dispose() {
    c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.size;
    return SizedBox(
      width: s * 2,
      height: s * 2,
      child: AnimatedBuilder(
        animation: c,
        builder: (context, _) => Stack(
          alignment: Alignment.center,
          children: [
            Container(
              width: s + s * c.value,
              height: s + s * c.value,
              decoration: BoxDecoration(color: AppColors.ok.withValues(alpha: 0.35 * (1 - c.value)), shape: BoxShape.circle),
            ),
            Container(width: s, height: s, decoration: BoxDecoration(color: AppColors.ok, shape: BoxShape.circle)),
          ],
        ),
      ),
    );
  }
}

/// 연한 색 사각 칸 안의 아이콘 (목록 앞 아이콘, 통계 칸, 메달 등)
/// color 를 주면 그 색 계열, 안 주면 포인트(파랑) 계열. gradient 는 예전 호환용으로 첫 색만 쓴다.
class GlowIcon extends StatelessWidget {
  const GlowIcon({super.key, required this.icon, this.size = 40, this.gradient, this.color});

  final IconData icon;
  final double size;
  final Gradient? gradient;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final c = color ?? (gradient is LinearGradient ? (gradient as LinearGradient).colors.first : AppColors.accent);
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: c.withValues(alpha: AppColors.dark ? 0.18 : 0.12),
        borderRadius: BorderRadius.circular(size * 0.32),
      ),
      child: Icon(icon, size: size * 0.5, color: c),
    );
  }
}

/// 숫자 하나를 크게 보여 주는 통계 칸 (현황판 요약 등)
class StatCard extends StatelessWidget {
  const StatCard({super.key, required this.label, required this.value, this.sub, this.color, this.icon});

  final String label;
  final String value;
  final String? sub;
  final Color? color;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    return RaisedCard(
      margin: EdgeInsets.zero,
      padding: const EdgeInsets.all(Gap.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            children: [
              if (icon != null) ...[
                Icon(icon, size: 16, color: color ?? AppColors.inkSoft),
                const SizedBox(width: 6),
              ],
              Expanded(
                child: Text(label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(color: AppColors.inkSoft, fontSize: AppType.caption, fontWeight: FontWeight.w500)),
              ),
            ],
          ),
          const SizedBox(height: Gap.sm),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(value,
                style: TextStyle(color: AppColors.ink, fontSize: 24, fontWeight: FontWeight.w700, height: 1.15, letterSpacing: -0.5)),
          ),
          if (sub != null) ...[
            const SizedBox(height: Gap.xs),
            Text(sub!, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: AppColors.inkSoft, fontSize: AppType.micro)),
          ],
        ],
      ),
    );
  }
}

/// 화면 안 구역 제목
class SectionLabel extends StatelessWidget {
  const SectionLabel(this.text, {super.key, this.trailing});

  final String text;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, Gap.xxl, 4, Gap.md),
      child: Row(
        children: [
          Expanded(
            child: Text(text,
                style: TextStyle(color: AppColors.ink, fontSize: AppType.title, fontWeight: FontWeight.w700, letterSpacing: -0.3)),
          ),
          if (trailing != null) trailing!,
        ],
      ),
    );
  }
}

/// "시연용" 안내 띠: 포인트 환전·결제·광고처럼 실제로는 처리되지 않는 모의 기능 화면 맨 위에 둔다
class DemoBanner extends StatelessWidget {
  const DemoBanner({super.key, this.text = '시연용 기능이에요. 실제 돈이나 상품은 오가지 않아요.'});

  final String text;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: Gap.md),
      padding: const EdgeInsets.symmetric(horizontal: Gap.lg, vertical: Gap.md),
      decoration: BoxDecoration(
        color: AppColors.card2,
        borderRadius: BorderRadius.circular(kControlRadius),
      ),
      child: Row(
        children: [
          Icon(Icons.info_outline_rounded, size: 18, color: AppColors.inkSoft),
          const SizedBox(width: Gap.sm),
          Expanded(child: Text(text, style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft, fontWeight: FontWeight.w500))),
        ],
      ),
    );
  }
}

/// 설정/메뉴형 목록 한 묶음: 흰 면 안에 줄 여러 개 (토스 설정 화면 같은 모양)
class MenuGroup extends StatelessWidget {
  const MenuGroup({super.key, required this.children, this.title, this.margin = const EdgeInsets.only(bottom: Gap.md)});

  final List<Widget> children;
  final String? title;
  final EdgeInsetsGeometry margin;

  @override
  Widget build(BuildContext context) {
    return RaisedCard(
      margin: margin,
      padding: const EdgeInsets.symmetric(vertical: Gap.sm),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (title != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(Gap.page, Gap.md, Gap.page, Gap.xs),
              child: Text(title!, style: TextStyle(color: AppColors.inkSoft, fontSize: AppType.caption, fontWeight: FontWeight.w600)),
            ),
          ...children,
        ],
      ),
    );
  }
}

/// 성공률 표기: 0.75 → "75%", 1.0 → "100%", null → "-"
String percentText(num? average) {
  if (average == null) return '-';
  return '${(average.toDouble() * 100).round()}%';
}
