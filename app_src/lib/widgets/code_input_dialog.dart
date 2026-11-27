import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

/// 완료 코드 직접 입력 (카메라를 못 쓸 때). 요청자 화면의 숫자 6자리를 친다.
/// 숫자 키패드로 열리고, 숫자만 받고, 6자리가 다 차야 "완료하기"가 눌린다. 입력한 코드를 돌려준다 (취소하면 null).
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
  void initState() {
    super.initState();
    ctrl.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    ctrl.dispose();
    super.dispose();
  }

  bool get ready => ctrl.text.length == 6;

  void submit() {
    if (ready) Navigator.of(context).pop(ctrl.text);
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('완료 코드 입력'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Text('요청자 화면의 숫자 6자리를 입력해 주세요.', textAlign: TextAlign.center),
          const SizedBox(height: 16),
          TextField(
            controller: ctrl,
            autofocus: true,
            keyboardType: TextInputType.number,
            textAlign: TextAlign.center,
            maxLength: 6,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
            style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w800, letterSpacing: 10),
            decoration: const InputDecoration(hintText: '000000', counterText: ''),
            onSubmitted: (_) => submit(),
          ),
        ],
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('취소')),
        FilledButton(onPressed: ready ? submit : null, child: const Text('완료하기')),
      ],
    );
  }
}
