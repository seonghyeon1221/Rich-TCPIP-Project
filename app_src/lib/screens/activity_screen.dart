import 'package:flutter/material.dart';

import '../widgets/request_feed.dart';

/// 내 활동: 내가 올린 요청 / 내가 돕는 요청 (당겨서 새로고침 또는 새로고침 버튼)
class ActivityScreen extends StatefulWidget {
  const ActivityScreen({super.key});

  @override
  State<ActivityScreen> createState() => _ActivityScreenState();
}

class _ActivityScreenState extends State<ActivityScreen> {
  int version = 0;

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('내 활동'),
          actions: [
            IconButton(tooltip: '새로고침', icon: const Icon(Icons.refresh), onPressed: () => setState(() => version += 1)),
          ],
          bottom: const TabBar(tabs: [Tab(text: '내 요청'), Tab(text: '내가 돕는 일')]),
        ),
        body: TabBarView(
          children: [
            RequestFeed(query: const {'scope': 'requested'}, version: version, emptyText: '올린 요청이 없어요.'),
            RequestFeed(query: const {'scope': 'helping'}, version: version, emptyText: '돕고 있는 요청이 없어요.'),
          ],
        ),
      ),
    );
  }
}
