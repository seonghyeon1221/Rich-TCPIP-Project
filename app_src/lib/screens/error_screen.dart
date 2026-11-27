import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/store.dart';
import '../widgets/server_dialog.dart';
import '../widgets/ui.dart';

/// 서버에 접속하지 못했을 때 (서버 꺼짐 / 같은 Wi-Fi 아님 / 계정 정지 등)
class ErrorScreen extends StatelessWidget {
  const ErrorScreen({super.key, required this.state});

  final AppState state;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const HeroIcon(icon: Icons.wifi_off_rounded, size: 88),
              const SizedBox(height: 20),
              Text(
                state.message ?? '접속하지 못했습니다.',
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.titleLarge,
              ),
              const SizedBox(height: 8),
              Text(
                '리치는 같은 Wi-Fi 에 연결된 사람끼리만 쓸 수 있어요.\nWi-Fi 에 연결되면 그 곳의 그룹이 자동으로 열려요.',
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(color: Theme.of(context).colorScheme.onSurfaceVariant),
              ),
              const SizedBox(height: 28),
              FilledButton(onPressed: state.bootstrap, child: const Text('다시 시도')),
              const SizedBox(height: 8),
              if (!Store.serverFixed) OutlinedButton(onPressed: () => showServerDialog(context), child: const Text('서버 주소 설정')),
              TextButton(onPressed: state.logout, child: const Text('로그아웃')),
            ],
          ),
        ),
      ),
    );
  }
}
