import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';

/// 로그인된 기기 목록. 다른 기기는 여기서 로그아웃시킬 수 있다 (이 기기는 설정의 로그아웃 버튼으로).
class DevicesScreen extends StatefulWidget {
  const DevicesScreen({super.key});

  @override
  State<DevicesScreen> createState() => _DevicesScreenState();
}

class _DevicesScreenState extends State<DevicesScreen> {
  List<Map<String, dynamic>>? devices;
  int maxDevices = 3;
  String? error;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    setState(() => error = null);
    try {
      final res = await Api.i.call('GET', '/me/devices');
      if (!mounted) return;
      final raw = res['devices'];
      setState(() {
        maxDevices = (res['maxDevices'] as num?)?.toInt() ?? 3;
        devices = raw is List ? raw.map((e) => asMap(e)).toList() : [];
      });
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    }
  }

  Future<void> revoke(Map<String, dynamic> d) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('이 기기를 로그아웃할까요?'),
        content: Text('"${d['name']}" 에서 로그아웃돼요. 다시 쓰려면 그 기기에서 로그인해야 해요.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('취소')),
          FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('로그아웃')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await Api.i.call('DELETE', '/me/devices/${d['id']}');
      await load();
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final list = devices;
    return Scaffold(
      appBar: AppBar(title: const Text('로그인된 기기')),
      body: error != null
          ? Center(
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Text(error!),
                TextButton(onPressed: load, child: const Text('다시 시도')),
              ]),
            )
          : list == null
              ? const Center(child: CircularProgressIndicator())
              : RefreshIndicator(
                  onRefresh: load,
                  child: ListView(
                    physics: const AlwaysScrollableScrollPhysics(),
                    children: [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
                        child: Text(
                          '한 계정으로 최대 $maxDevices대까지 로그인할 수 있어요. (${list.length}/$maxDevices)',
                          style: TextStyle(color: AppColors.inkSoft, fontSize: 13),
                        ),
                      ),
                      for (final d in list)
                        ListTile(
                          leading: Icon(d['current'] == true ? Icons.smartphone : Icons.devices_other_outlined),
                          title: Text('${d['name']}${d['current'] == true ? ' (이 기기)' : ''}'),
                          subtitle: Text('마지막 접속 ${d['lastSeenAt'] ?? '-'}'),
                          trailing: d['current'] == true
                              ? null
                              : TextButton(onPressed: () => revoke(d), child: const Text('로그아웃')),
                        ),
                    ],
                  ),
                ),
    );
  }
}
