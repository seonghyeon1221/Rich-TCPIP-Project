import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';

/// 카테고리별 알림 설정: 새 도움 요청이 올라왔을 때 어떤 카테고리의 알림을 받을지 고른다.
/// (내가 쓸 수 있는 카테고리만 서버가 내려준다)
class NotificationSettingsScreen extends StatefulWidget {
  const NotificationSettingsScreen({super.key});

  @override
  State<NotificationSettingsScreen> createState() => _NotificationSettingsScreenState();
}

class _NotificationSettingsScreenState extends State<NotificationSettingsScreen> {
  List<Map<String, dynamic>> cats = [];
  bool loading = true;
  bool busy = false;
  String? error;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    setState(() {
      loading = cats.isEmpty;
      error = null;
    });
    try {
      final res = await Api.i.call('GET', '/notifications/settings');
      apply(res);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        error = e.message;
        loading = false;
      });
    }
  }

  void apply(Map<String, dynamic> res) {
    if (!mounted) return;
    final raw = res['categories'];
    setState(() {
      cats = raw is List ? raw.map((e) => asMap(e)).toList() : [];
      loading = false;
      error = null;
    });
  }

  void toast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  /// 스위치를 바로 바꿔 보여주고 서버에 저장한다. 실패하면 되돌린다.
  Future<void> toggle(String code, bool on) async {
    final before = cats;
    setState(() => cats = [for (final c in cats) c['code'] == code ? {...c, 'notify': on} : c]);
    try {
      final res = await Api.i.call('PUT', '/notifications/settings', body: {
        'settings': {code: on},
      });
      apply(res);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => cats = before);
      toast(e.message);
    }
  }

  Future<void> setAll(bool on) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      final res = await Api.i.call('PUT', '/notifications/settings', body: {'all': on});
      apply(res);
    } on ApiException catch (e) {
      toast(e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final allOn = cats.isNotEmpty && cats.every((c) => c['notify'] == true);
    return Scaffold(
      appBar: AppBar(title: const Text('알림 설정')),
      body: SafeArea(
        child: Builder(builder: (context) {
          if (loading) return const Center(child: CircularProgressIndicator());
          if (error != null && cats.isEmpty) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(error!, textAlign: TextAlign.center),
                    const SizedBox(height: 12),
                    FilledButton(onPressed: load, child: const Text('다시 시도')),
                  ],
                ),
              ),
            );
          }
          return ListView(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
            children: [
              const Padding(
                padding: EdgeInsets.fromLTRB(4, 8, 4, 12),
                child: Text(
                  '같은 Wi-Fi 에서 새 도움 요청이 올라왔을 때, 켜 둔 카테고리의 알림만 받아요.',
                  style: TextStyle(fontSize: 13, color: AppColors.inkSoft, height: 1.4),
                ),
              ),
              Card(
                clipBehavior: Clip.antiAlias,
                child: Column(
                  children: [
                    SwitchListTile(
                      title: const Text('전체', style: TextStyle(fontWeight: FontWeight.w800)),
                      value: allOn,
                      onChanged: busy ? null : setAll,
                    ),
                    const Divider(height: 1),
                    for (final c in cats)
                      SwitchListTile(
                        title: Text('${c['name'] ?? ''}'),
                        value: c['notify'] == true,
                        onChanged: (v) => toggle('${c['code']}', v),
                      ),
                  ],
                ),
              ),
            ],
          );
        }),
      ),
    );
  }
}
