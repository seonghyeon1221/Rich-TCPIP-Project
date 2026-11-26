import 'package:flutter/material.dart';

/// 대기 중인 내 요청의 제목/설명 고치기. 저장하면 {title, description} 을 돌려준다 (취소하면 null).
Future<Map<String, String>?> showEditRequestDialog(BuildContext context, {required String title, required String description}) {
  return showDialog<Map<String, String>>(
    context: context,
    builder: (_) => _EditRequestDialog(title: title, description: description),
  );
}

class _EditRequestDialog extends StatefulWidget {
  const _EditRequestDialog({required this.title, required this.description});

  final String title;
  final String description;

  @override
  State<_EditRequestDialog> createState() => _EditRequestDialogState();
}

class _EditRequestDialogState extends State<_EditRequestDialog> {
  late final TextEditingController titleCtrl = TextEditingController(text: widget.title);
  late final TextEditingController descCtrl = TextEditingController(text: widget.description);
  String? error;

  @override
  void dispose() {
    titleCtrl.dispose();
    descCtrl.dispose();
    super.dispose();
  }

  void save() {
    final t = titleCtrl.text.trim();
    if (t.length < 2) {
      setState(() => error = '제목은 2자 이상 입력해 주세요.');
      return;
    }
    Navigator.of(context).pop(<String, String>{'title': t, 'description': descCtrl.text.trim()});
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('요청 고치기'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(controller: titleCtrl, maxLength: 100, decoration: const InputDecoration(labelText: '제목')),
            const SizedBox(height: 4),
            TextField(
              controller: descCtrl,
              maxLength: 1000,
              maxLines: 4,
              decoration: const InputDecoration(labelText: '설명 (선택)', alignLabelWithHint: true),
            ),
            if (error != null) ...[
              const SizedBox(height: 8),
              Text(error!, style: TextStyle(color: Theme.of(context).colorScheme.error, fontSize: 13)),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('취소')),
        FilledButton(onPressed: save, child: const Text('저장')),
      ],
    );
  }
}
