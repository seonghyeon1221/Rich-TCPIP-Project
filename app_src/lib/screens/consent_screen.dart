import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';
import '../widgets/ui.dart';
import 'account_screen.dart';
import 'legal_screen.dart';

/// 약관이 새 버전으로 바뀌었을 때 나오는 화면. 필수 문서를 다시 읽고 동의해야 앱을 계속 쓸 수 있다.
/// 동의하고 싶지 않으면 로그아웃하거나 탈퇴할 수 있다.
class ConsentScreen extends StatefulWidget {
  const ConsentScreen({super.key, required this.state});

  final AppState state;

  @override
  State<ConsentScreen> createState() => _ConsentScreenState();
}

class _ConsentScreenState extends State<ConsentScreen> {
  List<LegalDoc>? docs;
  String? error;
  final Set<String> agreed = {};
  bool marketing = false;
  bool busy = false;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    setState(() => error = null);
    try {
      final d = await LegalDoc.fetchAll();
      if (mounted) setState(() => docs = d);
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    }
  }

  Future<void> readAndAgree(LegalDoc d) async {
    final ok = await Navigator.of(context).push<bool>(
      MaterialPageRoute<bool>(builder: (_) => LegalDocScreen(doc: d, requireRead: true)),
    );
    if (ok == true && mounted) setState(() => agreed.add(d.id));
  }

  bool get requiredDone {
    final d = docs;
    if (d == null) return false;
    return d.where((x) => x.isRequired).every((x) => agreed.contains(x.id));
  }

  Future<void> submit() async {
    final d = docs;
    if (d == null || !requiredDone || busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final body = <String, dynamic>{
        for (final x in d)
          if (x.isRequired) x.id: x.version,
        'marketing': marketing,
      };
      await Api.i.call('POST', '/legal/consent', body: body);
      await widget.state.loadMe(); // consentNeeded 가 false 가 되면 메인 화면으로 넘어간다
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = docs;
    return Scaffold(
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            const SizedBox(height: 12),
            const HeroIcon(icon: Icons.fact_check_outlined, size: 84),
            const SizedBox(height: 18),
            Text('약관이 바뀌었어요', textAlign: TextAlign.center, style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            Text(
              '후기·팁·단골 도우미와 앱 안 탈퇴 같은 내용이 더해졌어요.\n새 약관을 읽고 동의하면 계속 쓸 수 있어요.',
              textAlign: TextAlign.center,
              style: TextStyle(color: AppColors.inkSoft, height: 1.5),
            ),
            const SizedBox(height: 20),
            if (error != null) ...[
              Text(error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
              TextButton(onPressed: load, child: const Text('다시 불러오기')),
            ],
            if (d == null && error == null) const Padding(padding: EdgeInsets.all(12), child: Center(child: CircularProgressIndicator())),
            if (d != null)
              Card(
                margin: EdgeInsets.zero,
                child: Column(
                  children: [
                    for (final x in d)
                      if (x.isRequired)
                        CheckboxListTile(
                          value: agreed.contains(x.id),
                          controlAffinity: ListTileControlAffinity.leading,
                          // 읽지 않은 문서는 체크할 수 없고, 누르면 문서가 열린다
                          onChanged: (v) async {
                            if (v == true) {
                              await readAndAgree(x);
                            } else {
                              setState(() => agreed.remove(x.id));
                            }
                          },
                          title: Text('[필수] ${x.title}', style: const TextStyle(fontSize: 14)),
                        ),
                    CheckboxListTile(
                      value: marketing,
                      controlAffinity: ListTileControlAffinity.leading,
                      onChanged: (v) => setState(() => marketing = v == true),
                      title: const Text('[선택] 광고성 정보 수신', style: TextStyle(fontSize: 14)),
                    ),
                  ],
                ),
              ),
            const SizedBox(height: 16),
            FilledButton(
              onPressed: busy || !requiredDone ? null : submit,
              child: Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Text(busy ? '처리 중…' : '동의합니다')),
            ),
            const SizedBox(height: 8),
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                TextButton(onPressed: () => widget.state.logout(), child: const Text('로그아웃')),
                TextButton(
                  onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => DeleteAccountScreen(state: widget.state))),
                  child: Text('동의하지 않고 탈퇴', style: TextStyle(color: AppColors.danger)),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
