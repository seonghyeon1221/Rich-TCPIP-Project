import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../app_state.dart';
import '../screens/request_detail_screen.dart';
import '../services/api.dart';
import '../services/realtime.dart';
import 'request_widgets.dart';
import 'ui.dart';

/// 요청 목록 (당겨서 새로고침, 더 보기). query 나 version 이 바뀌면 처음부터 다시 불러온다.
class RequestFeed extends StatefulWidget {
  const RequestFeed({
    super.key,
    required this.query,
    this.version = 0,
    this.emptyText = '표시할 요청이 없습니다.',
  });

  final Map<String, String> query;
  final int version;
  final String emptyText;

  @override
  State<RequestFeed> createState() => _RequestFeedState();
}

class _RequestFeedState extends State<RequestFeed> {
  List<Map<String, dynamic>> items = [];
  bool loading = true;
  bool loadingMore = false;
  String? error;
  int page = 1;
  int totalPages = 1;
  StreamSubscription<Map<String, dynamic>>? sub;
  Timer? debounce;

  @override
  void initState() {
    super.initState();
    load();
    // 새 알림(새 요청, 수락, 완료 등)이 오면 목록을 조용히 다시 불러온다
    sub = Realtime.i.events.listen((_) {
      debounce?.cancel();
      debounce = Timer(const Duration(milliseconds: 700), () {
        if (mounted && !loadingMore) load();
      });
    });
  }

  @override
  void dispose() {
    sub?.cancel();
    debounce?.cancel();
    super.dispose();
  }

  @override
  void didUpdateWidget(RequestFeed old) {
    super.didUpdateWidget(old);
    if (old.version != widget.version || !mapEquals(old.query, widget.query)) load();
  }

  Future<void> load() async {
    setState(() {
      loading = true;
      error = null;
    });
    try {
      final res = await Api.i.call('GET', '/requests', query: {...widget.query, 'page': '1', 'pageSize': '20'});
      if (!mounted) return;
      setState(() {
        items = _items(res);
        page = 1;
        totalPages = (res['totalPages'] as num?)?.toInt() ?? 1;
        loading = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        error = e.message;
        loading = false;
      });
    }
  }

  Future<void> loadMore() async {
    if (loadingMore) return;
    setState(() => loadingMore = true);
    try {
      final res = await Api.i.call('GET', '/requests', query: {...widget.query, 'page': '${page + 1}', 'pageSize': '20'});
      if (!mounted) return;
      setState(() {
        items = [...items, ..._items(res)];
        page += 1;
        totalPages = (res['totalPages'] as num?)?.toInt() ?? totalPages;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => loadingMore = false);
    }
  }

  List<Map<String, dynamic>> _items(Map<String, dynamic> res) {
    final raw = res['items'];
    if (raw is! List) return [];
    return raw.map((e) => asMap(e)).toList();
  }

  Future<void> open(int id) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => RequestDetailScreen(requestId: id)));
    if (mounted) load();
  }

  @override
  Widget build(BuildContext context) {
    if (loading && items.isEmpty) return const Center(child: CircularProgressIndicator());
    if (error != null) {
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
    return RefreshIndicator(
      onRefresh: load,
      child: items.isEmpty
          ? ListView(physics: const AlwaysScrollableScrollPhysics(), children: [
              const SizedBox(height: 72),
              EmptyState(
                icon: Icons.volunteer_activism_outlined,
                title: widget.emptyText,
                subtitle: '아래로 당겨서 새로고침할 수 있어요.',
              ),
            ])
          : ListView.builder(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 88),
              itemCount: items.length + (page < totalPages ? 1 : 0),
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
                final it = items[i];
                return RequestTile(item: it, onTap: () => open((it['id'] as num).toInt()));
              },
            ),
    );
  }
}
