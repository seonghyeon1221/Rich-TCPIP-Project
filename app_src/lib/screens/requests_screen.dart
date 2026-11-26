import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/location.dart';
import '../theme.dart';
import '../widgets/bell_button.dart';
import '../widgets/request_feed.dart';
import '../widgets/ui.dart';
import 'create_request_screen.dart';
import 'request_detail_screen.dart';

/// 근처(같은 Wi-Fi 그룹) 도움 요청 목록: 카테고리 필터 + 검색 + 정렬
class RequestsScreen extends StatefulWidget {
  const RequestsScreen({super.key});

  @override
  State<RequestsScreen> createState() => _RequestsScreenState();
}

class _RequestsScreenState extends State<RequestsScreen> {
  final TextEditingController searchCtrl = TextEditingController();
  List<Map<String, dynamic>> categories = [];
  String? category; // null = 전체
  String keyword = '';
  String sort = 'recent'; // recent | distance
  LatLng? loc;
  int version = 0;
  int? selectedId; // 넓은 화면에서 오른쪽에 열어 둔 요청

  @override
  void initState() {
    super.initState();
    loadCategories();
    LocationService.tryCurrent().then((p) {
      if (mounted && p != null) setState(() => loc = p);
    });
  }

  @override
  void dispose() {
    searchCtrl.dispose();
    super.dispose();
  }

  Future<void> loadCategories() async {
    try {
      final res = await Api.i.call('GET', '/categories');
      final raw = res['categories'];
      if (!mounted || raw is! List) return;
      setState(() => categories = raw.map((e) => asMap(e)).toList());
    } on ApiException {
      // 카테고리를 못 불러와도 목록은 볼 수 있다
    }
  }

  Map<String, String> get query {
    final q = <String, String>{'scope': 'open', 'sort': sort == 'distance' && loc != null ? 'distance' : 'recent'};
    if (category != null) q['category'] = category!;
    if (keyword.isNotEmpty) q['q'] = keyword;
    if (loc != null) {
      q['lat'] = loc!.lat.toString();
      q['lng'] = loc!.lng.toString();
    }
    return q;
  }

  void submitSearch(String v) => setState(() => keyword = v.trim());

  Future<void> toggleSort() async {
    if (sort == 'recent') {
      loc ??= await LocationService.tryCurrent();
      if (!mounted) return;
      if (loc == null) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('현재 위치를 확인할 수 없어 거리순으로 정렬할 수 없습니다.')));
        return;
      }
      setState(() => sort = 'distance');
    } else {
      setState(() => sort = 'recent');
    }
  }

  Future<void> create() async {
    final created = await Navigator.of(context).push<bool>(
      MaterialPageRoute<bool>(builder: (_) => CreateRequestScreen(categories: categories)),
    );
    if (created == true && mounted) setState(() => version += 1);
  }

  Widget buildList(bool wide) {
    return Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.sm, Gap.lg, Gap.sm),
            child: TextField(
              controller: searchCtrl,
              textInputAction: TextInputAction.search,
              onSubmitted: submitSearch,
              decoration: InputDecoration(
                hintText: '제목/내용 검색',
                fillColor: AppColors.card,
                prefixIcon: const Icon(Icons.search_rounded),
                suffixIcon: keyword.isEmpty
                    ? null
                    : IconButton(
                        icon: const Icon(Icons.clear),
                        onPressed: () {
                          searchCtrl.clear();
                          submitSearch('');
                        },
                      ),
              ),
            ),
          ),
          SizedBox(
            height: 44,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: Gap.lg),
              children: [
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: ChoiceChip(
                    label: const Text('전체'),
                    selected: category == null,
                    onSelected: (_) => setState(() => category = null),
                  ),
                ),
                for (final c in categories)
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      label: Text('${c['name']}'),
                      selected: category == c['code'],
                      onSelected: (_) => setState(() => category = c['code'] as String?),
                    ),
                  ),
              ],
            ),
          ),
          Expanded(
            child: RequestFeed(
              query: query,
              onSelect: wide ? (id) => setState(() => selectedId = id) : null,
              selectedId: wide ? selectedId : null,
              version: version,
              emptyText: keyword.isEmpty && category == null ? '아직 올라온 요청이 없어요.' : '조건에 맞는 요청이 없어요.',
            ),
          ),
        ],
      );
  }

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, c) {
        final wide = c.maxWidth >= kWideBreakpoint - 120;
        final id = selectedId;
        return Scaffold(
          appBar: AppBar(
            title: const Text('도움 요청'),
            actions: [
              IconButton(tooltip: '새로고침', icon: const Icon(Icons.refresh), onPressed: () => setState(() => version += 1)),
              TextButton.icon(
                onPressed: toggleSort,
                icon: Icon(sort == 'distance' ? Icons.near_me : Icons.schedule, size: 18),
                label: Text(sort == 'distance' ? '가까운 순' : '최신순'),
              ),
              if (wide)
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                  child: FilledButton.icon(
                    style: FilledButton.styleFrom(minimumSize: const Size(64, 40)),
                    onPressed: create,
                    icon: const Icon(Icons.add, size: 18),
                    label: const Text('도움 요청하기'),
                  ),
                ),
              const BellButton(),
            ],
          ),
          // 넓은 화면에서는 오른쪽 상세를 가리지 않도록 위쪽 버튼으로 대신한다
          floatingActionButton: wide
              ? null
              : FloatingActionButton.extended(
                  onPressed: create,
                  icon: const Icon(Icons.add),
                  label: const Text('도움 요청하기'),
                ),
          body: wide
              ? Row(
                  children: [
                    Expanded(flex: 5, child: buildList(true)),
                    VerticalDivider(width: 1, color: AppColors.line),
                    Expanded(
                      flex: 6,
                      child: id == null
                          ? const Center(
                              child: EmptyState(
                                icon: Icons.touch_app_outlined,
                                title: '요청을 골라 보세요',
                                subtitle: '왼쪽 목록에서 요청을 누르면 여기에 자세히 보여요.',
                              ),
                            )
                          : RequestDetailScreen(key: ValueKey<int>(id), requestId: id),
                    ),
                  ],
                )
              : buildList(false),
        );
      },
    );
  }
}
