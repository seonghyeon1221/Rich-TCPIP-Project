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
    final prompt = (net['prompt'] ?? (isNew ? '새 그룹을 만들고 가입하시겠습니까?' : '그룹에 가입하시겠습니까?')).toString();

    return Scaffold(
      appBar: AppBar(
        title: const Text('그룹 가입'),
        actions: [TextButton(onPressed: widget.state.logout, child: const Text('로그아웃'))],
      ),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const HeroIcon(icon: Icons.wifi_rounded),
              const SizedBox(height: 16),
              if (!isNew)
                Text(
                  '${group['name'] ?? '이 Wi-Fi 그룹'}  ·  ${group['memberCount'] ?? 0}명',
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w900),
                ),
              const SizedBox(height: 8),
              Text(prompt, textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleMedium?.copyWith(height: 1.4)),
              if (isNew) ...[
                const SizedBox(height: 12),
                const Text(
                  '그룹 이름은 이 지역(동네 수준)을 바탕으로 자동으로 정해져요.\n'
                  '위치 권한을 허용하지 않으면 일반 이름으로 만들어져요.',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 12, color: AppColors.inkSoft),
                ),
              ],
              if (error != null) ...[
                const SizedBox(height: 8),
                Text(error!, textAlign: TextAlign.center, style: TextStyle(color: Theme.of(context).colorScheme.error)),
              ],
              const SizedBox(height: 24),
              FilledButton(
                onPressed: busy ? null : join,
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Text(busy ? '가입 중…' : '가입하기'),
                ),
              ),
              const SizedBox(height: 4),
              const Text(
                '같은 Wi-Fi 에 연결된 사람들끼리만 서로의 요청을 볼 수 있어요.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12, color: AppColors.inkSoft),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
