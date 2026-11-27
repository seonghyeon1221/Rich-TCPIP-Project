import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';
import '../widgets/group_name_dialog.dart';
import '../widgets/join_group.dart';
import '../widgets/request_widgets.dart';
import '../widgets/ui.dart';

/// 내 Wi-Fi 그룹: 리치의 그룹은 Wi-Fi(네트워크) 하나에 하나씩.
/// 지금 연결된 Wi-Fi 의 그룹만 열리고, 다른 그룹은 그 Wi-Fi 에 연결해야 들어갈 수 있다.
class WifiGroupsScreen extends StatefulWidget {
  const WifiGroupsScreen({super.key, required this.state});

  final AppState state;

  @override
  State<WifiGroupsScreen> createState() => _WifiGroupsScreenState();
}

class _WifiGroupsScreenState extends State<WifiGroupsScreen> {
  List<Map<String, dynamic>>? groups;
  String? error;
  bool checking = false;

  AppState get state => widget.state;

  @override
  void initState() {
    super.initState();
    state.addListener(_onState);
    load();
  }

  @override
  void dispose() {
    state.removeListener(_onState);
    super.dispose();
  }

  int? _gid;
  int _gver = -1;
  void _onState() {
    if (!mounted) return;
    // Wi-Fi 가 바뀌었거나, 이 기기에서 그룹 이름을 바꾸거나 가입/나가기를 했으면 바로 다시 불러온다
    if (_gid != state.groupId || _gver != state.groupsVersion) load();
  }

  Future<void> load() async {
    _gid = state.groupId;
    _gver = state.groupsVersion;
    try {
      final r = await Api.i.call('GET', '/groups/mine');
      if (!mounted) return;
      final raw = r['groups'];
      setState(() {
        groups = raw is List ? raw.map((e) => asMap(e)).toList() : [];
        error = null;
      });
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    }
  }

  Future<void> recheck() async {
    setState(() => checking = true);
    final before = state.groupId;
    await state.recheckNetwork();
    await load();
    if (!mounted) return;
    setState(() => checking = false);
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(state.groupId == before ? '지금도 같은 Wi-Fi 그룹이에요.' : 'Wi-Fi 가 바뀌어 그룹을 전환했어요.'),
    ));
  }

  String dateText(Object? iso) {
    final t = iso == null ? null : DateTime.tryParse('$iso');
    if (t == null) return '-';
    final l = t.toLocal();
    return '${l.year}.${l.month}.${l.day}';
  }

  @override
  Widget build(BuildContext context) {
    final list = groups;
    final current = list?.where((g) => g['isCurrent'] == true).toList() ?? [];
    final others = list?.where((g) => g['isCurrent'] != true).toList() ?? [];
    return Scaffold(
      appBar: AppBar(title: const Text('내 Wi-Fi 그룹')),
      body: list == null
          ? Center(child: error == null ? const CircularProgressIndicator() : Text(error!))
          : RefreshIndicator(
              onRefresh: load,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.sm, Gap.lg, Gap.xxxl),
                children: [
                  for (final g in current)
                    RaisedCard(
                      padding: const EdgeInsets.all(Gap.xxl),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              GlowIcon(icon: Icons.wifi_rounded, size: 44, color: AppColors.accent),
                              const Spacer(),
                              StatePill('연결됨', color: AppColors.ok, background: AppColors.okSoft, dot: true),
                            ],
                          ),
                          const SizedBox(height: Gap.lg),
                          Text('${g['name'] ?? ''}', style: Theme.of(context).textTheme.headlineSmall),
                          if (g['customName'] != null)
                            Padding(
                              padding: const EdgeInsets.only(top: 2),
                              child: Text('기본 이름: ${g['defaultName']}', style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft)),
                            ),
                          const SizedBox(height: Gap.xl),
                          Row(
                            children: [
                              _kv('지금 접속', '${g['onlineCount'] ?? 0}명', AppColors.ok),
                              _kv('멤버', '${g['memberCount'] ?? 0}명', null),
                              _kv('가입일', dateText(g['joinedAt']), null),
                            ],
                          ),
                          const SizedBox(height: Gap.xl),
                          Row(
                            children: [
                              Expanded(
                                child: OutlinedButton(
                                  onPressed: () => showGroupNameDialog(context, state),
                                  child: const Text('이름 바꾸기'),
                                ),
                              ),
                              const SizedBox(width: Gap.sm),
                              Expanded(
                                child: FilledButton(
                                  onPressed: checking ? null : recheck,
                                  child: Text(checking ? '확인 중…' : 'Wi-Fi 다시 확인'),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: Gap.sm),
                          Center(
                            child: TextButton(
                              style: TextButton.styleFrom(foregroundColor: AppColors.danger),
                              onPressed: () => confirmLeaveGroup(context, state),
                              child: const Text('이 그룹에서 나가기'),
                            ),
                          ),
                        ],
                      ),
                    ),
                  if (others.isNotEmpty) ...[
                    const SectionLabel('다른 Wi-Fi 의 내 그룹'),
                    MenuGroup(
                      children: [
                        for (final g in others)
                          ListTile(
                            leading: GlowIcon(icon: Icons.wifi_off_rounded, size: 36, color: AppColors.inkMute),
                            title: Text('${g['name'] ?? ''}'),
                            subtitle: Text('멤버 ${g['memberCount'] ?? 0}명 · 마지막 방문 ${g['lastVisitedAt'] == null ? '-' : clockText('${g['lastVisitedAt']}')}'),
                            trailing: Text('연결 필요', style: TextStyle(fontSize: AppType.caption, color: AppColors.inkMute)),
                          ),
                      ],
                    ),
                  ],
                  const SectionLabel('Wi-Fi 그룹은 이렇게 움직여요'),
                  RaisedCard(
                    child: Column(
                      children: const [
                        _Step(n: 1, title: 'Wi-Fi 에 연결하면 그룹이 열려요', body: '같은 Wi-Fi(같은 공유기)에 연결된 사람끼리만 한 그룹이 돼요. 위치나 거리로 묶지 않아요.'),
                        _Step(n: 2, title: '처음 보는 Wi-Fi 면 새 그룹을 만들어요', body: '그 Wi-Fi 의 첫 멤버가 되면 그룹이 생기고, 나중에 연결한 사람은 가입만 하면 돼요.'),
                        _Step(n: 3, title: 'Wi-Fi 가 바뀌면 그룹도 바뀌어요', body: '집·학교·회사처럼 Wi-Fi 마다 그룹이 따로예요. 요청·채팅·랭킹도 그룹마다 분리돼요.'),
                        _Step(n: 4, title: '내 계정 정보는 모든 그룹에서 같아요', body: '닉네임·포인트·등급·프리미엄·기프티콘·후기는 계정에 저장돼요. 어느 그룹에서 모은 포인트든 어디서나 쓸 수 있어요.', last: true),
                      ],
                    ),
                  ),
                ],
              ),
            ),
    );
  }

  Widget _kv(String k, String v, Color? c) => Expanded(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(k, style: TextStyle(fontSize: AppType.micro, color: AppColors.inkSoft)),
            const SizedBox(height: 4),
            Text(v, style: TextStyle(fontSize: AppType.title, fontWeight: FontWeight.w700, color: c ?? AppColors.ink)),
          ],
        ),
      );
}

class _Step extends StatelessWidget {
  const _Step({required this.n, required this.title, required this.body, this.last = false});

  final int n;
  final String title;
  final String body;
  final bool last;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(bottom: last ? 0 : Gap.lg),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 24,
            height: 24,
            alignment: Alignment.center,
            decoration: BoxDecoration(color: AppColors.accentSoft, shape: BoxShape.circle),
            child: Text('$n', style: TextStyle(fontSize: AppType.micro, fontWeight: FontWeight.w700, color: AppColors.accent)),
          ),
          const SizedBox(width: Gap.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: const TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w600)),
                const SizedBox(height: 4),
                Text(body, style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft, height: 1.5)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
