import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../services/api.dart';
import '../services/location.dart';
import '../services/store.dart';

/// 서버 주소 설정. 시뮬레이터/에뮬레이터는 기본값, 실제 폰은 서버 PC 의 Wi-Fi IP 로 바꾼다.
Future<void> showServerDialog(BuildContext context) {
  return showDialog<void>(context: context, builder: (_) => const _ServerDialog());
}

class _ServerDialog extends StatefulWidget {
  const _ServerDialog();

  @override
  State<_ServerDialog> createState() => _ServerDialogState();
}

class _ServerDialogState extends State<_ServerDialog> {
  final TextEditingController ctrl = TextEditingController(text: Store.serverUrl);
  final TextEditingController locCtrl = TextEditingController(text: Store.devLocation ?? '');
  String? result;
  String? locResult;
  bool testing = false;
  bool locating = false;

  @override
  void dispose() {
    ctrl.dispose();
    locCtrl.dispose();
    super.dispose();
  }

  Future<void> save() async {
    final loc = locCtrl.text.trim();
    if (kDebugMode && loc.isNotEmpty && LocationService.parse(loc) == null) {
      setState(() => locResult = '테스트 위치는 "위도,경도" 형식으로 입력해 주세요. 예: 37.5665,126.9780');
      return;
    }
    await Store.setServerUrl(ctrl.text.trim());
    if (kDebugMode) await Store.setDevLocation(loc);
    if (!mounted) return;
    Navigator.of(context).pop();
  }

  /// 이 기기의 실제 위치를 읽어 입력칸에 채운다 (그대로 다른 기기에 붙여 넣으면 같은 위치가 된다)
  Future<void> fillRealLocation() async {
    setState(() {
      locating = true;
      locResult = null;
    });
    try {
      final p = await LocationService.currentReal();
      locCtrl.text = '${p.lat.toStringAsFixed(6)},${p.lng.toStringAsFixed(6)}';
      locResult = '이 기기의 실제 위치를 채웠어요. 저장을 눌러야 적용돼요.';
    } on LocationException catch (e) {
      locResult = e.message;
    } catch (_) {
      locResult = '현재 위치를 가져오지 못했습니다.';
    }
    if (!mounted) return;
    setState(() => locating = false);
  }

  Future<void> test() async {
    await Store.setServerUrl(ctrl.text.trim());
    setState(() {
      testing = true;
      result = null;
    });
    try {
      final h = await Api.i.open('GET', '/health');
      result = '연결 성공 (서버 v${h['version'] ?? '?'})';
    } on ApiException catch (e) {
      result = e.message;
    }
    if (!mounted) return;
    setState(() => testing = false);
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('설정'),
      content: SingleChildScrollView(
       child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          TextField(
            controller: ctrl,
            keyboardType: TextInputType.url,
            autocorrect: false,
            decoration: const InputDecoration(hintText: 'http://192.168.0.10:3000'),
          ),
          const SizedBox(height: 8),
          const Text(
            'iOS 시뮬레이터/크롬: http://127.0.0.1:3000\n안드로이드 에뮬레이터: http://10.0.2.2:3000\n실제 폰: 서버 PC 의 Wi-Fi IP (서버 시작 때 출력됨)',
            style: TextStyle(fontSize: 12),
          ),
          if (result != null) ...[
            const SizedBox(height: 8),
            Text(result!, style: const TextStyle(fontWeight: FontWeight.bold)),
          ],
          if (kDebugMode) ...[
            const Divider(height: 24),
            const Text('테스트 위치 (개발용)', style: TextStyle(fontWeight: FontWeight.bold)),
            const SizedBox(height: 4),
            TextField(
              controller: locCtrl,
              autocorrect: false,
              decoration: const InputDecoration(hintText: '위도,경도  예: 37.5665,126.9780'),
            ),
            const SizedBox(height: 4),
            Wrap(
              spacing: 8,
              children: [
                OutlinedButton(onPressed: locating ? null : fillRealLocation, child: Text(locating ? '가져오는 중…' : '현재 위치 가져오기')),
                OutlinedButton(onPressed: () => setState(() => locCtrl.clear()), child: const Text('지우기')),
              ],
            ),
            const SizedBox(height: 4),
            const Text(
              '두 기기에 같은 값을 넣으면 같은 위치로 취급돼요. 비워 두면 실제 위치를 써요.',
              style: TextStyle(fontSize: 12),
            ),
            if (locResult != null) ...[
              const SizedBox(height: 4),
              Text(locResult!, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold)),
            ],
          ],
        ],
       ),
      ),
      actions: [
        TextButton(onPressed: testing ? null : test, child: Text(testing ? '확인 중…' : '연결 테스트')),
        TextButton(onPressed: save, child: const Text('저장')),
      ],
    );
  }
}
