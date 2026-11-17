import 'dart:async';

import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/realtime.dart';
import '../theme.dart';
import '../widgets/request_widgets.dart';
import '../widgets/ui.dart';
import 'notification_settings_screen.dart';
import 'request_detail_screen.dart';

/// 알림함: 받은 알림 목록 (앱을 꺼 둔 동안 놓친 알림 포함). 탭하면 읽음 처리 + 해당 요청으로 이동.
class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});

  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  List<Map<String, dynamic>> items = [];
  bool loading = true;
  bool loadingMore = false;
  String? error;
  int? nextBefore;
  StreamSubscription<Map<String, dynamic>>? sub;
  Timer? debounce;

  @override
  void initState() {
    super.initState();
    load();
    // 새 알림이 오면 목록을 다시 불러온다 (연달아 와도 한 번만)
    sub = Realtime.i.events.listen((_) {
      debounce?.cancel();
      debounce = Timer(const Duration(milliseconds: 500), () {
        if (mounted) load();
      });
    });
  }

  @override
  void dispose() {
    sub?.cancel();
    debounce?.cancel();
    super.dispose();
  }

  Future<void> load() async {
    try {
      final res = await Api.i.call('GET', '/notifications', query: {'limit': '30'});
      if (!mounted) return;
      final raw = res['items'];
      setState(() {
        items = raw is List ? raw.map((e) => asMap(e)).toList() : [];
        nextBefore = (res['nextBefore'] as num?)?.toInt();
        error = null;
        loading = false;
      });
      final n = res['unreadCount'];
      if (n is num) Realtime.i.setUnread(n.toInt());
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        error = e.message;
        loading = false;
      });
    }
  }

  Future<void> loadMore() async {
    final before = nextBefore;
    if (before == null || loadingMore) return;
    setState(() => loadingMore = true);
    try {
      final res = await Api.i.call('GET', '/notifications', query: {'limit': '30', 'before': '$before'});
      if (!mounted) return;
      final raw = res['items'];
      setState(() {
        if (raw is List) items = [...items, ...raw.map((e) => asMap(e))];
        nextBefore = (res['nextBefore'] as num?)?.toInt();
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => loadingMore = false);
    }
  }

  Future<void> markAllRead() async {
    try {
      final res = await Api.i.call('POST', '/notifications/read', body: {'all': true});
      if (!mounted) return;
      setState(() {
        items = [for (final n in items) {...n, 'read': true}];
      });
      final n = res['unreadCount'];
      Realtime.i.setUnread(n is num ? n.toInt() : 0);
    } on ApiException catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    }
  }

  Future<void> openItem(Map<String, dynamic> n) async {
    final id = (n['id'] as num?)?.toInt();
    final reqId = (n['requestId'] as num?)?.toInt();
    if (id != null && n['read'] != true) {
      setState(() => items = [for (final x in items) x['id'] == n['id'] ? {...x, 'read': true} : x]);
      try {
        final res = await Api.i.call('POST', '/notifications/read', body: {'ids': [id]});
        final c = res['unreadCount'];
        if (c is num) Realtime.i.setUnread(c.toInt());
      } on ApiException {
        // 읽음 표시는 실패해도 이동은 계속
      }
    }
    if (reqId != null && mounted) {
      await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => RequestDetailScreen(requestId: reqId)));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('알림'),
        actions: [
          TextButton(onPressed: items.any((n) => n['read'] != true) ? markAllRead : null, child: const Text('모두 읽음')),
          IconButton(
            tooltip: '알림 설정',
            icon: const Icon(Icons.tune),
            onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const NotificationSettingsScreen())),
          ),
        ],
      ),
      body: Builder(builder: (context) {
        if (loading) return const Center(child: CircularProgressIndicator());
        if (error != null && items.isEmpty) {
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
          child: items.isEmpty
              ? ListView(physics: const AlwaysScrollableScrollPhysics(), children: const [
                  SizedBox(height: 72),
                  EmptyState(
                    icon: Icons.notifications_none,
                    title: '받은 알림이 없어요.',
                    subtitle: '새 도움 요청이나 진행 소식이 오면 여기에 모여요.',
                  ),
                ])
              : ListView.builder(
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
                  itemCount: items.length + (nextBefore != null ? 1 : 0),
                  itemBuilder: (context, i) {
                    if (i == items.length) {
                      return Padding(
                        padding: const EdgeInsets.all(8),
                        child: OutlinedButton(
                          onPressed: loadingMore ? null : loadMore,
                          child: Text(loadingMore ? '불러오는 중…' : '더 보기'),
                        ),
                      );
                    }
                    final n = items[i];
                    final unread = n['read'] != true;
                    return Card(
                      color: unread ? AppColors.coralSoft.withValues(alpha: 0.45) : AppColors.card,
                      child: ListTile(
                        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
                        leading: CircleAvatar(
                          backgroundColor: unread ? AppColors.coralSoft : AppColors.line,
                          child: Icon(
                            unread ? Icons.notifications_active : Icons.notifications_none,
                            color: unread ? AppColors.coral : AppColors.inkSoft,
                          ),
                        ),
                        title: Text('${n['title'] ?? ''}', style: TextStyle(fontWeight: unread ? FontWeight.w800 : FontWeight.w600)),
                        subtitle: Text('${n['body'] ?? ''}\n${clockText(n['createdAt']?.toString())}'),
                        isThreeLine: true,
                        onTap: () => openItem(n),
                      ),
                    );
                  },
                ),
        );
      }),
    );
  }
}
