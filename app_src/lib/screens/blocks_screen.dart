import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/realtime.dart';
import '../theme.dart';
import '../widgets/request_widgets.dart';
import '../widgets/ui.dart';

/// 차단 관리: 내가 차단한 사람 목록 + 해제
class BlocksScreen extends StatefulWidget {
  const BlocksScreen({super.key});

  @override
  State<BlocksScreen> createState() => _BlocksScreenState();
}

class _BlocksScreenState extends State<BlocksScreen> {
  List<Map<String, dynamic>> blocks = [];
  bool loading = true;
  String? error;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final res = await Api.i.call('GET', '/blocks');
      if (!mounted) return;
      final raw = res['blocks'];
      setState(() {
        blocks = raw is List ? raw.map((e) => asMap(e)).toList() : [];
        loading = false;
        error = null;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        error = e.message;
        loading = false;
      });
    }
  }

  void toast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  Future<void> unblock(Map<String, dynamic> b) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        content: Text("'${b['nickname']}' 님의 차단을 해제할까요?"),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('아니오')),
          FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('해제')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    try {
      await Api.i.call('DELETE', '/blocks/${b['ref']}');
      Realtime.i.requestChanged(); // 그 사람의 요청·랭킹이 목록에 다시 보이게
      toast('차단을 해제했어요.');
    } on ApiException catch (e) {
      toast(e.message);
    }
    await load();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('차단 관리')),
      body: SafeArea(child: Builder(builder: (context) {
        if (loading) return const Center(child: CircularProgressIndicator());
        if (error != null && blocks.isEmpty) {
          return Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(error!, textAlign: TextAlign.center),
                  const SizedBox(height: 12),
                  FilledButton(
                    onPressed: () {
                      setState(() => loading = true);
                      load();
                    },
                    child: const Text('다시 시도'),
                  ),
                ],
              ),
            ),
          );
        }
        return RefreshIndicator(
          onRefresh: load,
          child: blocks.isEmpty
              ? ListView(physics: const AlwaysScrollableScrollPhysics(), children: const [
                  SizedBox(height: 72),
                  EmptyState(
                    icon: Icons.shield_outlined,
                    title: '차단한 사람이 없어요.',
                    subtitle: '불편한 상대는 요청 상세 화면의 ⋮ 메뉴에서 차단할 수 있어요.',
                  ),
                ])
              : ListView.builder(
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: const EdgeInsets.all(16),
                  itemCount: blocks.length,
                  itemBuilder: (context, i) {
                    final b = blocks[i];
                    return Card(
                      child: ListTile(
                        leading: CircleAvatar(
                          backgroundColor: AppColors.accentSoft,
                          child: Icon(Icons.block, color: AppColors.accent),
                        ),
                        title: Text('${b['nickname'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w700)),
                        subtitle: Text('차단한 날 ${clockText(b['blockedAt']?.toString())}'),
                        trailing: TextButton(onPressed: () => unblock(b), child: const Text('해제')),
                      ),
                    );
                  },
                ),
        );
      })),
    );
  }
}
