import 'package:flutter/material.dart';

import '../theme.dart';

/// 둥근 연한 배경 위의 큰 아이콘 (시작/그룹 가입/오류 화면의 대표 그림)
class HeroIcon extends StatelessWidget {
  const HeroIcon({super.key, required this.icon, this.size = 96, this.color = AppColors.coral, this.background = AppColors.coralSoft});

  final IconData icon;
  final double size;
  final Color color;
  final Color background;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(color: background, shape: BoxShape.circle),
        child: Icon(icon, size: size * 0.5, color: color),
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
          HeroIcon(icon: icon, size: 72),
          const SizedBox(height: 16),
          Text(title, textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
          if (subtitle != null) ...[
            const SizedBox(height: 6),
            Text(subtitle!, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.inkSoft, fontSize: 13)),
          ],
        ],
      ),
    );
  }
}

/// 작은 알약 모양 라벨 (카테고리, 포인트, 등급 등)
class Pill extends StatelessWidget {
  const Pill(this.text, {super.key, this.color = AppColors.coral, this.background = AppColors.coralSoft, this.icon});

  final String text;
  final Color color;
  final Color background;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(color: background, borderRadius: BorderRadius.circular(999)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[Icon(icon, size: 13, color: color), const SizedBox(width: 4)],
          Text(text, style: TextStyle(color: color, fontSize: 12, fontWeight: FontWeight.w800)),
        ],
      ),
    );
  }
}

/// 화면 안 구역 제목
class SectionLabel extends StatelessWidget {
  const SectionLabel(this.text, {super.key});

  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 12, 4, 8),
      child: Text(text, style: const TextStyle(color: AppColors.inkSoft, fontSize: 13, fontWeight: FontWeight.w800)),
    );
  }
}
