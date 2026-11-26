import 'package:flutter/material.dart';

import '../app_state.dart';
import '../theme.dart';
import '../widgets/server_dialog.dart';
import 'signup_screen.dart';

class WelcomeScreen extends StatelessWidget {
  const WelcomeScreen({super.key, required this.state});

  final AppState state;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.card,
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(Gap.xxl, Gap.sm, Gap.xxl, Gap.xxl),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Align(
                    alignment: Alignment.centerRight,
                    child: IconButton(
                      tooltip: '서버 주소 설정',
                      icon: Icon(Icons.settings_outlined, color: AppColors.inkMute),
                      onPressed: () => showServerDialog(context),
                    ),
                  ),
                  const Spacer(flex: 2),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: Container(
                      width: 56,
                      height: 56,
                      decoration: BoxDecoration(color: AppColors.accent, borderRadius: BorderRadius.circular(16)),
                      child: const Icon(Icons.volunteer_activism_rounded, color: Colors.white, size: 28),
                    ),
                  ),
                  const SizedBox(height: Gap.xxl),
                  Text(
                    '같은 Wi-Fi 이웃끼리\n서로 돕고 포인트를 모아요',
                    style: TextStyle(fontSize: 28, height: 1.35, fontWeight: FontWeight.w700, color: AppColors.ink, letterSpacing: -0.8),
                  ),
                  const SizedBox(height: Gap.md),
                  Text(
                    '택배 대신 받기, 장보기, 잠깐 맡기기까지.\n가까운 이웃에게 부탁하고, 도와주면 포인트를 받아요.',
                    style: TextStyle(fontSize: AppType.body, height: 1.6, color: AppColors.inkSoft),
                  ),
                  if (state.message != null) ...[
                    const SizedBox(height: Gap.lg),
                    Text(state.message!, style: TextStyle(color: AppColors.danger, fontSize: AppType.sub)),
                  ],
                  const Spacer(flex: 3),
                  FilledButton(
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(builder: (_) => SignUpScreen(state: state)),
                    ),
                    child: const Text('시작하기'),
                  ),
                  const SizedBox(height: Gap.sm),
                  TextButton(
                    style: TextButton.styleFrom(foregroundColor: AppColors.inkSoft, minimumSize: const Size.fromHeight(48)),
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(builder: (_) => SignUpScreen(state: state, mode: AuthMode.logIn)),
                    ),
                    child: const Text('이미 계정이 있어요'),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
