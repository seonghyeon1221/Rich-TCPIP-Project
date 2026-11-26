import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';
import '../widgets/ui.dart';

/// 현재 Wi-Fi 의 그룹에 처음 들어갈 때: "그룹에 가입하시겠습니까?"
class GroupScreen extends StatefulWidget {
  const GroupScreen({super.key, required this.state});

  final AppState state;

  @override
  State<GroupScreen> createState() => _GroupScreenState();
}

class _GroupScreenState extends State<GroupScreen> {
  bool busy = false;
  String? error;

  @override
  void initState() {
    super.initState();
    // 이 Wi-Fi 에 아직 그룹이 없으면(내가 첫 사용자) 묻지 않고 바로 만들어서 가입시킨다.
    // 이미 있는 그룹에 들어가는 경우(join_available)는 기존대로 "가입하시겠습니까?" 로 확인한다.
    if (widget.state.network['state'] == 'no_group') {
      busy = true; // 첫 화면부터 "만드는 중" 으로 보이게 (join() 이 끝나면 풀린다)
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) join();
      });
    }
  }

  Future<void> join() async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await widget.state.joinGroup();
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final net = widget.state.network;
    final isNew = net['state'] == 'no_group';
    final group = asMap(net['group']);
    final online = (group['onlineCount'] as num?)?.toInt() ?? 0;
    final members = (group['memberCount'] as num?)?.toInt() ?? 0;

    final title = isNew
        ? (error == null ? '새 Wi-Fi 를 발견했어요\n이 곳의 첫 그룹을 만들고 있어요' : '그룹을 만들지 못했어요')
        : '이 Wi-Fi 에 그룹이 있어요\n가입하고 함께할까요?';

    return Scaffold(
      backgroundColor: AppColors.card,
      appBar: AppBar(
        backgroundColor: AppColors.card,
        actions: [TextButton(onPressed: widget.state.logout, child: Text('로그아웃', style: TextStyle(color: AppColors.inkSoft)))],
      ),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: ListView(
              padding: const EdgeInsets.fromLTRB(Gap.xxl, Gap.sm, Gap.xxl, Gap.xxl),
              children: [
                const _WifiRipple(),
                const SizedBox(height: Gap.xxl),
                Text(title,
                    style: TextStyle(fontSize: 24, height: 1.4, fontWeight: FontWeight.w700, color: AppColors.ink, letterSpacing: -0.6)),
                const SizedBox(height: Gap.sm),
                Text(
                  isNew
                      ? '리치의 그룹은 Wi-Fi 하나에 하나씩 생겨요. 나중에 이 Wi-Fi 에 연결한 사람은 이 그룹에 가입하게 돼요.'
                      : '같은 Wi-Fi 에 연결된 사람끼리만 서로의 요청을 보고 도울 수 있어요.',
                  style: TextStyle(fontSize: AppType.body, color: AppColors.inkSoft, height: 1.6),
                ),
                const SizedBox(height: Gap.xxl),
                if (!isNew)
                  Container(
                    padding: const EdgeInsets.all(Gap.xl),
                    decoration: BoxDecoration(color: AppColors.card2, borderRadius: BorderRadius.circular(kRadius)),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('${group['name'] ?? '이 Wi-Fi 그룹'}',
                            style: const TextStyle(fontSize: AppType.title, fontWeight: FontWeight.w700)),
                        const SizedBox(height: Gap.sm),
                        Row(
                          children: [
                            const OnlineDot(),
                            const SizedBox(width: 6),
                            Text('지금 접속 $online명', style: const TextStyle(fontSize: AppType.sub, fontWeight: FontWeight.w600)),
                            Text('  ·  멤버 $members명', style: TextStyle(fontSize: AppType.sub, color: AppColors.inkSoft)),
                          ],
                        ),
                      ],
                    ),
                  ),
                const SizedBox(height: Gap.lg),
                _point(Icons.wifi_rounded, 'Wi-Fi 가 곧 그룹이에요', '동네 반경이 아니라, 같은 공유기에 연결된 사람끼리만 모여요.'),
                _point(Icons.swap_horiz_rounded, 'Wi-Fi 가 바뀌면 그룹도 바뀌어요', '집·학교·회사 Wi-Fi 마다 그룹이 따로 열리고 자동으로 전환돼요.'),
                if (isNew)
                  _point(Icons.badge_outlined, '이름은 자동으로 정해져요', '위치를 허용하면 지역을 바탕으로, 아니면 일반 이름으로 만들어요. 내가 볼 이름은 나중에 바꿀 수 있어요.'),
                if (error != null) ...[
                  const SizedBox(height: Gap.md),
                  Text(error!, style: TextStyle(color: AppColors.danger, fontSize: AppType.sub)),
                ],
              ],
            ),
          ),
        ),
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(Gap.xxl, Gap.sm, Gap.xxl, Gap.lg),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              FilledButton(
                style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(54)),
                onPressed: busy ? null : join,
                child: Text(busy ? (isNew ? '만드는 중…' : '가입 중…') : (isNew ? '다시 시도' : '이 Wi-Fi 그룹에 가입하기')),
              ),
              TextButton(
                style: TextButton.styleFrom(foregroundColor: AppColors.inkSoft),
                onPressed: busy ? null : widget.state.recheckNetwork,
                child: const Text('다른 Wi-Fi 에 연결했어요 (다시 확인)'),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _point(IconData icon, String title, String body) => Padding(
        padding: const EdgeInsets.only(bottom: Gap.lg),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            GlowIcon(icon: icon, size: 36, color: AppColors.accent),
            const SizedBox(width: Gap.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, style: const TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 2),
                  Text(body, style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft, height: 1.5)),
                ],
              ),
            ),
          ],
        ),
      );
}

/// Wi-Fi 신호가 퍼져 나가는 그림 (가운데 Wi-Fi 아이콘 + 번지는 원)
class _WifiRipple extends StatefulWidget {
  const _WifiRipple();

  @override
  State<_WifiRipple> createState() => _WifiRippleState();
}

class _WifiRippleState extends State<_WifiRipple> with SingleTickerProviderStateMixin {
  late final AnimationController c = AnimationController(vsync: this, duration: const Duration(milliseconds: 2400))..repeat();

  @override
  void dispose() {
    c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: Alignment.centerLeft,
      child: SizedBox(
        width: 96,
        height: 96,
        child: AnimatedBuilder(
          animation: c,
          builder: (context, _) => Stack(
            alignment: Alignment.center,
            children: [
              for (final k in [0.0, 0.5])
                Builder(builder: (context) {
                  final t = (c.value + k) % 1.0;
                  return Container(
                    width: 56 + 40 * t,
                    height: 56 + 40 * t,
                    decoration: BoxDecoration(shape: BoxShape.circle, color: AppColors.accent.withValues(alpha: 0.18 * (1 - t))),
                  );
                }),
              Container(
                width: 56,
                height: 56,
                decoration: BoxDecoration(color: AppColors.accent, borderRadius: BorderRadius.circular(18)),
                child: const Icon(Icons.wifi_rounded, color: Colors.white, size: 28),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
