import 'package:flutter/material.dart';

import '../app_state.dart';
import '../theme.dart';
import 'animated_emoji.dart';

/// 프리미엄 움짤 이모티콘 고르기 (카테고리별). 프리미엄 화면과 프로필 편집 창에서 함께 쓴다.
/// categories: 서버 GET /premium 의 emojiCategories ([{name, items:[...]}]). 비어 있으면 options 를 한 묶음으로.
class EmojiPicker extends StatelessWidget {
  const EmojiPicker({
    super.key,
    required this.categories,
    required this.options,
    required this.current,
    required this.onPick,
  });

  final List<Map<String, dynamic>> categories;
  final List<String> options;
  final String? current;
  final void Function(String emoji)? onPick; // null 이면 누를 수 없음 (저장 중 등)

  @override
  Widget build(BuildContext context) {
    final cats = categories.isNotEmpty ? categories : [<String, dynamic>{'name': '전체', 'items': options}];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final cat in cats) ...[
          const SizedBox(height: 14),
          Text('${cat['name'] ?? ''}', style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft, fontWeight: FontWeight.w600)),
          const SizedBox(height: 8),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final e in (cat['items'] is List ? (cat['items'] as List).map((x) => '$x') : const <String>[]))
                EmojiTile(emoji: e, selected: current == e, onTap: onPick == null ? null : () => onPick!(e)),
            ],
          ),
        ],
        const SizedBox(height: 10),
        Text('움직이는 이모티콘: Google Noto Emoji Animation (CC BY 4.0)', style: TextStyle(fontSize: 11, color: AppColors.inkMute)),
      ],
    );
  }

  /// 서버 응답(GET /premium)에서 카테고리 목록을 꺼낸다
  static List<Map<String, dynamic>> categoriesOf(Map<String, dynamic> info) =>
      info['emojiCategories'] is List ? (info['emojiCategories'] as List).map((e) => asMap(e)).toList() : <Map<String, dynamic>>[];

  static List<String> optionsOf(Map<String, dynamic> info) =>
      info['emojiOptions'] is List ? (info['emojiOptions'] as List).map((e) => '$e').toList() : <String>[];
}

/// 이모티콘 고르기 칸: 움짤로 미리 보여 주고, 고른 것은 테두리로 표시
class EmojiTile extends StatelessWidget {
  const EmojiTile({super.key, required this.emoji, required this.selected, required this.onTap});

  final String emoji;
  final bool selected;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final r = BorderRadius.circular(14);
    return Material(
      color: selected ? AppColors.accentSoft : AppColors.card2,
      borderRadius: r,
      child: InkWell(
        borderRadius: r,
        onTap: onTap,
        child: Container(
          width: 52,
          height: 52,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            borderRadius: r,
            border: Border.all(color: selected ? AppColors.accent : Colors.transparent, width: 2),
          ),
          child: AnimatedEmoji(emoji, size: 28),
        ),
      ),
    );
  }
}
