import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';

/// 서버가 내려주는 약관 문서 (GET /legal). 본문은 서버가 관리하므로 앱을 다시 만들지 않아도 바뀐다.
class LegalDoc {
  LegalDoc({required this.id, required this.title, required this.isRequired, required this.version, required this.body});

  final String id;
  final String title;
  final bool isRequired;
  final String version;
  final String body;

  static Future<List<LegalDoc>> fetchAll() async {
    final res = await Api.i.open('GET', '/legal');
    final raw = res['documents'];
    if (raw is! List) return [];
    return raw.map((e) {
      final m = asMap(e);
      return LegalDoc(
        id: '${m['id']}',
        title: '${m['title']}',
        isRequired: m['required'] == true,
        version: '${m['version']}',
        body: '${m['body']}',
      );
    }).toList();
  }
}

/// 약관 한 건 읽기. requireRead 이면 끝까지 내려야 "동의합니다" 버튼이 켜지고, 누르면 true 를 돌려준다.
class LegalDocScreen extends StatefulWidget {
  const LegalDocScreen({super.key, required this.doc, this.requireRead = false});

  final LegalDoc doc;
  final bool requireRead;

  @override
  State<LegalDocScreen> createState() => _LegalDocScreenState();
}

class _LegalDocScreenState extends State<LegalDocScreen> {
  final ScrollController sc = ScrollController();
  bool reachedEnd = false;

  @override
  void initState() {
    super.initState();
    sc.addListener(check);
    // 첫 화면에서 이미 다 보이는 짧은 문서도 있을 수 있으므로 그린 뒤 한 번 확인한다
    WidgetsBinding.instance.addPostFrameCallback((_) => check());
  }

  @override
  void dispose() {
    sc.dispose();
    super.dispose();
  }

  void check() {
    if (reachedEnd || !sc.hasClients) return;
    final p = sc.position;
    if (p.pixels >= p.maxScrollExtent - 24) {
      setState(() => reachedEnd = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final doc = widget.doc;
    return Scaffold(
      appBar: AppBar(title: Text(doc.title)),
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: Scrollbar(
                controller: sc,
                child: SingleChildScrollView(
                  controller: sc,
                  padding: const EdgeInsets.fromLTRB(20, 16, 20, 24),
                  child: Text(doc.body, style: const TextStyle(fontSize: 14, height: 1.6)),
                ),
              ),
            ),
            if (widget.requireRead)
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 8, 20, 12),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (!reachedEnd)
                      Padding(
                        padding: EdgeInsets.only(bottom: 8),
                        child: Text('끝까지 내려서 읽으면 동의할 수 있어요.', style: TextStyle(fontSize: 12, color: AppColors.inkSoft)),
                      ),
                    SizedBox(
                      width: double.infinity,
                      child: FilledButton(
                        onPressed: reachedEnd ? () => Navigator.of(context).pop(true) : null,
                        child: const Padding(padding: EdgeInsets.symmetric(vertical: 8), child: Text('동의합니다')),
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// 설정 > 약관 및 정책: 동의 없이 언제든 다시 읽어 볼 수 있는 목록
class LegalListScreen extends StatefulWidget {
  const LegalListScreen({super.key});

  @override
  State<LegalListScreen> createState() => _LegalListScreenState();
}

class _LegalListScreenState extends State<LegalListScreen> {
  List<LegalDoc>? docs;
  String? error;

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

  @override
  Widget build(BuildContext context) {
    final list = docs;
    return Scaffold(
      appBar: AppBar(title: const Text('약관 및 정책')),
      body: error != null
          ? Center(
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Text(error!),
                TextButton(onPressed: load, child: const Text('다시 시도')),
              ]),
            )
          : list == null
              ? const Center(child: CircularProgressIndicator())
              : ListView(
                  children: [
                    for (final d in list)
                      ListTile(
                        title: Text(d.title),
                        subtitle: Text(d.isRequired ? '필수 · 버전 ${d.version}' : '선택 · 버전 ${d.version}'),
                        trailing: const Icon(Icons.chevron_right),
                        onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => LegalDocScreen(doc: d))),
                      ),
                  ],
                ),
    );
  }
}
