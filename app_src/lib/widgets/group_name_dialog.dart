import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';

/// 내가 보는 그룹 이름 바꾸기. 바꾼 이름은 나에게만 보이고 다른 멤버에게는 기본 이름이 그대로 보인다.
Future<void> showGroupNameDialog(BuildContext context, AppState state) {
  return showDialog<void>(context: context, builder: (_) => _GroupNameDialog(state: state));
}

class _GroupNameDialog extends StatefulWidget {
  const _GroupNameDialog({required this.state});

  final AppState state;

  @override
  State<_GroupNameDialog> createState() => _GroupNameDialogState();
}

class _GroupNameDialogState extends State<_GroupNameDialog> {
  static final _re = RegExp(r'^[가-힣A-Za-z0-9 _-]{2,30}$');

  late final TextEditingController ctrl;
  late final String defaultName;
  late final String? customName;
  bool busy = false;
  String? error;

  @override
  void initState() {
    super.initState();
    final g = asMap(widget.state.network['group']);
    customName = g['customName'] as String?;
    defaultName = (g['defaultName'] ?? g['name'] ?? '').toString();
    ctrl = TextEditingController(text: customName ?? '');
  }

  @override
  void dispose() {
    ctrl.dispose();
    super.dispose();
  }

  Future<void> save(String? name) async {
    final t = name?.trim().replaceAll(RegExp(r'\s+'), ' ');
    if (t != null && t.isNotEmpty && !_re.hasMatch(t)) {
      setState(() => error = '한글/영문/숫자/공백/_/- 2~30자로 입력해 주세요.');
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await widget.state.setGroupAlias((t == null || t.isEmpty) ? null : t);
      if (mounted) Navigator.of(context).pop();
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        busy = false;
        error = e.message;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('그룹 이름 바꾸기'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text('바꾼 이름은 나에게만 보여요.\n다른 멤버에게는 기본 이름이 그대로 보여요.', style: TextStyle(fontSize: 13, color: AppColors.inkSoft)),
          const SizedBox(height: 12),
          TextField(
            controller: ctrl,
            maxLength: 30,
            autofocus: true,
            decoration: InputDecoration(labelText: '내가 부를 이름', hintText: defaultName),
            onSubmitted: busy ? null : save,
          ),
          Text('기본 이름: $defaultName', style: const TextStyle(fontSize: 12)),
          if (error != null) ...[
            const SizedBox(height: 8),
            Text(error!, style: TextStyle(color: Theme.of(context).colorScheme.error, fontSize: 13)),
          ],
        ],
      ),
      actions: [
        TextButton(onPressed: busy ? null : () => Navigator.of(context).pop(), child: const Text('취소')),
        if (customName != null) TextButton(onPressed: busy ? null : () => save(null), child: const Text('기본 이름으로')),
        FilledButton(onPressed: busy ? null : () => save(ctrl.text), child: Text(busy ? '저장 중…' : '저장')),
      ],
    );
  }
}
