import 'package:flutter/material.dart';

const Map<String, String> reportReasons = {
  'prank': '장난 / 허위 요청',
  'abuse': '욕설 · 괴롭힘',
  'spam': '광고 · 도배',
  'fraud': '사기 · 금전 요구',
  'unsafe': '위험하거나 불쾌한 행동',
  'other': '기타',
};

/// 신고 입력창. 신고하면 {reason, detail(선택), alsoBlock} 를 돌려주고, 취소하면 null.
Future<Map<String, dynamic>?> showReportDialog(BuildContext context) {
  return showDialog<Map<String, dynamic>>(context: context, builder: (_) => const _ReportDialog());
}

class _ReportDialog extends StatefulWidget {
  const _ReportDialog();

  @override
  State<_ReportDialog> createState() => _ReportDialogState();
}

class _ReportDialogState extends State<_ReportDialog> {
  final TextEditingController detail = TextEditingController();
  String? reason;
  bool alsoBlock = false;
  String? error;

  @override
  void dispose() {
    detail.dispose();
    super.dispose();
  }

  void submit() {
    final r = reason;
    if (r == null) {
      setState(() => error = '신고 사유를 골라 주세요.');
      return;
    }
    Navigator.of(context).pop(<String, dynamic>{
      'reason': r,
      'detail': detail.text.trim(),
      'alsoBlock': alsoBlock,
    });
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('신고하기'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('이 요청의 상대방을 신고합니다. 신고는 상대방에게 알려지지 않아요.', style: TextStyle(fontSize: 12)),
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                for (final e in reportReasons.entries)
                  ChoiceChip(
                    label: Text(e.value),
                    selected: reason == e.key,
                    onSelected: (_) => setState(() {
                      reason = e.key;
                      error = null;
                    }),
                  ),
              ],
            ),
            const SizedBox(height: 12),
            TextField(
              controller: detail,
              maxLength: 500,
              maxLines: 3,
              decoration: const InputDecoration(hintText: '자세한 내용 (선택)'),
            ),
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              controlAffinity: ListTileControlAffinity.leading,
              title: const Text('이 사람 차단하기', style: TextStyle(fontSize: 14)),
              value: alsoBlock,
              onChanged: (v) => setState(() => alsoBlock = v ?? false),
            ),
            if (error != null) Text(error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('취소')),
        FilledButton(onPressed: submit, child: const Text('신고')),
      ],
    );
  }
}
