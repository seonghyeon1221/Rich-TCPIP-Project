import 'package:flutter/material.dart';

import '../theme.dart';
import '../widgets/bell_button.dart';
import '../widgets/request_feed.dart';

/// 내 활동: 내가 올린 요청 / 내가 돕는 요청. 상태별로 걸러서 볼 수 있다 (진행 중 · 완료 · 취소/마감).
class ActivityScreen extends StatefulWidget {
  const ActivityScreen({super.key});

  @override
  State<ActivityScreen> createState() => _ActivityScreenState();
}

class _Filter {
  const _Filter(this.label, this.status);

  final String label;
  final String? status; // 서버에 보낼 status (쉼표로 여러 개). null 이면 전체
}

const List<_Filter> _filters = [
  _Filter('전체', null),
  _Filter('진행 중', 'waiting,accepted,in_progress'),
  _Filter('완료', 'completed'),
  _Filter('취소·마감', 'cancelled,expired'),
];

class _ActivityScreenState extends State<ActivityScreen> {
  int version = 0;
  int filter = 0;

  Map<String, String> query(String scope) {
    final st = _filters[filter].status;
    return <String, String>{'scope': scope, if (st != null) 'status': st};
  }

  Widget filterBar() {
    return SizedBox(
      height: 52,
      child: ListView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: Gap.lg, vertical: Gap.sm),
        children: [
          for (var i = 0; i < _filters.length; i++)
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: ChoiceChip(
                label: Text(_filters[i].label),
                selected: filter == i,
                onSelected: (_) => setState(() => filter = i),
              ),
            ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final empty = filter == 0 ? null : '${_filters[filter].label} 상태의 요청이 없어요.';
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('내 활동'),
          actions: [
            IconButton(tooltip: '새로고침', icon: const Icon(Icons.refresh), onPressed: () => setState(() => version += 1)),
            const BellButton(),
          ],
          bottom: const TabBar(tabs: [Tab(text: '내 요청'), Tab(text: '내가 돕는 일')]),
        ),
        body: Column(
          children: [
            filterBar(),
            Expanded(
              child: TabBarView(
                children: [
                  RequestFeed(query: query('requested'), version: version, emptyText: empty ?? '올린 요청이 없어요.'),
                  RequestFeed(query: query('helping'), version: version, emptyText: empty ?? '돕고 있는 요청이 없어요.'),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
