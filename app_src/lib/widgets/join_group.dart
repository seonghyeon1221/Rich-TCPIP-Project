import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';
import 'ui.dart';

/// "그룹에 가입하시겠습니까?" 창 (아래에서 올라오는 시트).
/// 처음 들어왔을 때 한 번 자동으로 뜨고, 이후에는 가입 카드/버튼을 누르면 뜬다.
/// 가입하면 true, '나중에' 를 누르거나 닫으면 false.
Future<bool> showJoinGroupSheet(BuildContext context, AppState state) async {
  final ok = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    builder: (ctx) => _JoinSheet(state: state),
  );
  return ok == true;
}

class _JoinSheet extends StatefulWidget {
  const _JoinSheet({required this.state});

  final AppState state;

  @override
  State<_JoinSheet> createState() => _JoinSheetState();
}

class _JoinSheetState extends State<_JoinSheet> {
  bool busy = false;
  String? error;

  Future<void> join() async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await widget.state.joinGroup();
      if (mounted) Navigator.of(context).pop(true);
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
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

    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(Gap.xxl, 0, Gap.xxl, Gap.lg),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            GlowIcon(icon: Icons.wifi_rounded, size: 48, color: AppColors.accent),
            const SizedBox(height: Gap.lg),
            Text(
              isNew ? '이 Wi-Fi 에 첫 그룹을 만들고\n가입하시겠습니까?' : '이 Wi-Fi 의 그룹에\n가입하시겠습니까?',
              style: TextStyle(fontSize: AppType.h1, height: 1.4, fontWeight: FontWeight.w700, color: AppColors.ink, letterSpacing: -0.5),
            ),
            const SizedBox(height: Gap.sm),
            Text(
              '가입하면 이 Wi-Fi 이웃과 도움 요청·도와주기, 랭킹을 함께할 수 있어요. 닉네임·포인트·등급·기프티콘은 계정에 저장돼 어느 그룹에서나 그대로예요.',
              style: TextStyle(fontSize: AppType.sub, color: AppColors.inkSoft, height: 1.55),
            ),
            if (!isNew && group.isNotEmpty) ...[
              const SizedBox(height: Gap.lg),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(Gap.lg),
                decoration: BoxDecoration(color: AppColors.card2, borderRadius: BorderRadius.circular(kControlRadius)),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('${group['name'] ?? '이 Wi-Fi 그룹'}', style: const TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w700)),
                    const SizedBox(height: 6),
                    Row(
                      children: [
                        const OnlineDot(),
                        const SizedBox(width: 4),
                        Text('지금 접속 $online명', style: const TextStyle(fontSize: AppType.caption, fontWeight: FontWeight.w600)),
                        Text('  ·  멤버 $members명', style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft)),
                      ],
                    ),
                  ],
                ),
              ),
            ],
            if (error != null) ...[
              const SizedBox(height: Gap.md),
              Text(error!, style: TextStyle(color: AppColors.danger, fontSize: AppType.sub)),
            ],
            const SizedBox(height: Gap.xl),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: busy ? null : () => Navigator.of(context).pop(false),
                    child: const Text('나중에'),
                  ),
                ),
                const SizedBox(width: Gap.sm),
                Expanded(
                  flex: 2,
                  child: FilledButton(
                    onPressed: busy ? null : join,
                    child: Text(busy ? (isNew ? '만드는 중…' : '가입 중…') : (isNew ? '그룹 만들고 가입' : '가입하기')),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// 가입하라는 안내 카드 (홈/내 정보 맨 위). 누르면 가입 창이 뜬다.
class JoinGroupBanner extends StatelessWidget {
  const JoinGroupBanner({super.key, required this.state, this.margin = const EdgeInsets.only(bottom: Gap.md)});

  final AppState state;
  final EdgeInsetsGeometry margin;

  @override
  Widget build(BuildContext context) {
    final isNew = state.network['state'] == 'no_group';
    final name = '${asMap(state.network['group'])['name'] ?? ''}';
    return RaisedCard(
      margin: margin,
      tint: AppColors.accentSoft,
      onTap: () => showJoinGroupSheet(context, state),
      padding: const EdgeInsets.all(Gap.lg),
      child: Row(
        children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(color: AppColors.accent, borderRadius: BorderRadius.circular(12)),
            child: const Icon(Icons.wifi_rounded, color: Colors.white, size: 22),
          ),
          const SizedBox(width: Gap.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  isNew || name.isEmpty ? '이 Wi-Fi 그룹에 아직 가입하지 않았어요' : "'$name' 에 아직 가입하지 않았어요",
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: AppType.sub, fontWeight: FontWeight.w700, color: AppColors.ink),
                ),
                const SizedBox(height: 2),
                Text('가입하면 모든 기능을 쓸 수 있어요', style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft)),
              ],
            ),
          ),
          const SizedBox(width: Gap.sm),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(0, 40), padding: const EdgeInsets.symmetric(horizontal: 14)),
            onPressed: () => showJoinGroupSheet(context, state),
            child: const Text('가입하기', style: TextStyle(fontSize: AppType.sub)),
          ),
        ],
      ),
    );
  }
}

/// 가입 전 잠긴 기능 안내 (요청/상점/내 활동 탭 등)
class LockedFeature extends StatelessWidget {
  const LockedFeature({super.key, required this.state, required this.title, required this.icon, required this.description});

  final AppState state;
  final String title;
  final IconData icon;
  final String description;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: Padding(
            padding: const EdgeInsets.all(Gap.xxl),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Stack(
                  clipBehavior: Clip.none,
                  children: [
                    SizedBox(width: 80, height: 80, child: HeroIcon(icon: icon, size: 80, color: AppColors.inkMute, background: AppColors.card)),
                    Positioned(
                      right: -4,
                      bottom: -4,
                      child: Container(
                        padding: const EdgeInsets.all(6),
                        decoration: BoxDecoration(color: AppColors.ink, shape: BoxShape.circle, border: Border.all(color: AppColors.bg, width: 3)),
                        child: Icon(Icons.lock_rounded, size: 14, color: AppColors.bg),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: Gap.xl),
                Text('그룹에 가입해야 사용할 수 있어요',
                    textAlign: TextAlign.center, style: TextStyle(fontSize: AppType.h2, fontWeight: FontWeight.w700, color: AppColors.ink)),
                const SizedBox(height: Gap.sm),
                Text(description,
                    textAlign: TextAlign.center, style: TextStyle(fontSize: AppType.sub, color: AppColors.inkSoft, height: 1.55)),
                const SizedBox(height: Gap.xxl),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton(onPressed: () => showJoinGroupSheet(context, state), child: const Text('이 Wi-Fi 그룹에 가입하기')),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// 잠긴 버튼을 눌렀을 때 짧게 알려 주고 가입 창으로 안내
void showLockedNotice(BuildContext context, AppState state) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(
      content: const Text('그룹에 가입해야 사용할 수 있어요'),
      action: SnackBarAction(label: '가입하기', onPressed: () => showJoinGroupSheet(context, state)),
    ));
}

/// 그룹 나가기 확인 창 → 서버에 요청. 진행 중인 도움이 있으면 서버가 거절하고 그 이유를 보여 준다.
/// (내 정보 · 설정 · 내 Wi-Fi 그룹 어디서든 같은 흐름)
Future<void> confirmLeaveGroup(BuildContext context, AppState state) async {
  final name = '${state.group['name'] ?? '이 그룹'}';
  final messenger = ScaffoldMessenger.of(context);
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text("'$name' 에서 나갈까요?"),
      content: const Text('· 닉네임·포인트·등급·기프티콘은 그대로 남아요\n'
          '· 내가 올린 대기 중인 요청은 자동으로 취소돼요\n'
          '· 진행 중인 도움이 있으면 끝난 뒤에 나갈 수 있어요\n'
          '· 이 Wi-Fi 에서 언제든 다시 가입할 수 있어요'),
      actions: [
        TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('취소')),
        FilledButton(
          style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
          onPressed: () => Navigator.of(ctx).pop(true),
          child: const Text('나가기'),
        ),
      ],
    ),
  );
  if (ok != true) return;
  try {
    final cancelled = await state.leaveGroup();
    messenger.showSnackBar(SnackBar(
      content: Text(cancelled > 0 ? "'$name' 에서 나왔어요. 대기 중이던 요청 $cancelled건을 취소했어요." : "'$name' 에서 나왔어요."),
    ));
  } on ApiException catch (e) {
    messenger.showSnackBar(SnackBar(content: Text(e.message)));
  }
}
