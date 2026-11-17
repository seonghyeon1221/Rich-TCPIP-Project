import 'package:flutter/material.dart';

/// 완료 코드 직접 입력 (카메라를 못 쓸 때). 입력한 코드를 돌려준다 (취소하면 null).
/// 컨트롤러를 이 위젯이 직접 관리해서, 닫히는 애니메이션 중에 해제되는 문제가 없다.
Future<String?> showCodeInputDialog(BuildContext context) {
  return showDialog<String>(context: context, builder: (_) => const _CodeInputDialog());
}

class _CodeInputDialog extends StatefulWidget {
  const _CodeInputDialog();

  @override
  State<_CodeInputDialog> createState() => _CodeInputDialogState();
}

class _CodeInputDialogState extends State<_CodeInputDialog> {
  final TextEditingController ctrl = TextEditingController();

  @override
  void dispose() {
    ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('코드 직접 입력'),
      content: TextField(
        controller: ctrl,
        autofocus: true,
        decoration: const InputDecoration(hintText: '요청자가 알려준 코드'),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('취소')),
        FilledButton(onPressed: () => Navigator.of(context).pop(ctrl.text.trim()), child: const Text('완료하기')),
      ],
    );
  }
}
