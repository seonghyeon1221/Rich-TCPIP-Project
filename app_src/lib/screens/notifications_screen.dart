import 'dart:async';

import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/realtime.dart';
import '../theme.dart';
import '../widgets/animated_emoji.dart';
import '../widgets/request_widgets.dart';
import '../widgets/ui.dart';
import 'request_detail_screen.dart';

/// 알림함 (오른쪽 위 종 아이콘으로 연다): "읽지 않은 알림만" 보여 준다 (앱을 꺼 둔 동안 놓친 알림 포함).
/// 탭하면 읽음 처리되어 목록에서 사라지고 해당 요청으로 이동한다. 읽은 알림은 이 목록에 다시 나오지 않는다.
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
      final res = await Api.i.call('GET', '/notifications', query: {'limit': '30', 'unreadOnly': 'true'});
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
      final res = await Api.i.call('GET', '/notifications', query: {'limit': '30', 'unreadOnly': 'true', 'before': '$before'});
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
        items = [];
        nextBefore = null;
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
      setState(() => items = [for (final x in items) if (x['id'] != n['id']) x]); // 읽은 알림은 목록에서 바로 사라진다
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
          TextButton(onPressed: items.isNotEmpty ? markAllRead : null, child: const Text('모두 읽음')),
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
                    title: '새 알림이 없어요.',
                    subtitle: '새 도움 요청이나 진행 소식이 오면 여기에 모여요. 읽은 알림은 여기서 사라져요.',
                  ),
                ])
              : ListView.builder(
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.sm, Gap.lg, Gap.xxl),
                  itemCount: items.length + (nextBefore != null ? 1 : 0),
                  itemBuilder: (context, i) {
                    if (i == items.length) {
                      return Padding(
                        padding: const EdgeInsets.symmetric(vertical: Gap.sm),
                        child: OutlinedButton(
                          onPressed: loadingMore ? null : loadMore,
                          child: Text(loadingMore ? '불러오는 중…' : '더 보기'),
                        ),
                      );
                    }
                    final n = items[i];
                    final unread = n['read'] != true;
                    return RaisedCard(
                      margin: const EdgeInsets.only(bottom: Gap.sm),
                      padding: const EdgeInsets.all(Gap.lg),
                      onTap: () => openItem(n),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          GlowIcon(
                            icon: unread ? Icons.notifications_rounded : Icons.notifications_none_rounded,
                            size: 40,
                            color: unread ? AppColors.accent : AppColors.inkMute,
                          ),
                          const SizedBox(width: 14),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Expanded(
                                      child: Text('${n['title'] ?? ''}',
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: TextStyle(fontSize: AppType.body, fontWeight: unread ? FontWeight.w600 : FontWeight.w500)),
                                    ),
                                    if (unread)
                                      Container(
                                        width: 6,
                                        height: 6,
                                        margin: const EdgeInsets.only(left: Gap.sm),
                                        decoration: BoxDecoration(color: AppColors.live, shape: BoxShape.circle),
                                      ),
                                  ],
                                ),
                                const SizedBox(height: 4),
                                if (n['actor'] is Map) ...[
                                  Text.rich(TextSpan(children: nameSpans(asMap(n['actor']), emojiSize: 15)), // 올린 사람 + 프리미엄 움짤
                                      style: TextStyle(fontSize: AppType.sub, fontWeight: FontWeight.w600)),
                                  const SizedBox(height: 2),
                                ],
                                Text('${n['body'] ?? ''}', style: TextStyle(fontSize: AppType.sub, color: AppColors.inkSoft, height: 1.45)),
                                const SizedBox(height: 6),
                                Text(clockText(n['createdAt']?.toString()), style: TextStyle(fontSize: AppType.micro, color: AppColors.inkMute)),
                              ],
                            ),
                          ),
                        ],
                      ),
                    );
                  },
                ),
        );
      }),
    );
  }
}
