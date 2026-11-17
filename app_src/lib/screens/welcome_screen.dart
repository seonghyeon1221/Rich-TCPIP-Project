import 'package:flutter/material.dart';

import '../app_state.dart';
import '../theme.dart';
import '../widgets/server_dialog.dart';
import '../widgets/ui.dart';
import 'signup_screen.dart';

class WelcomeScreen extends StatelessWidget {
  const WelcomeScreen({super.key, required this.state});

  final AppState state;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Stack(
          children: [
            Align(
              alignment: Alignment.topRight,
              child: IconButton(
                tooltip: '서버 주소 설정',
                icon: const Icon(Icons.settings_outlined),
                onPressed: () => showServerDialog(context),
              ),
            ),
            Padding(
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const HeroIcon(icon: Icons.volunteer_activism_rounded, size: 128),
                  const SizedBox(height: 24),
                  const Text(
                    '리치',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 44, fontWeight: FontWeight.w900, color: AppColors.coral, letterSpacing: -1),
                  ),
                  const SizedBox(height: 8),
                  const Text(
                    '같은 Wi-Fi 이웃끼리\n서로 돕고 포인트를 모으세요',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 16, height: 1.5, color: AppColors.inkSoft),
                  ),
                  if (state.message != null) ...[
                    const SizedBox(height: 16),
                    Text(state.message!, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.danger)),
                  ],
                  const SizedBox(height: 40),
                  FilledButton(
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(builder: (_) => SignUpScreen(state: state)),
                    ),
                    child: const Padding(
                      padding: EdgeInsets.symmetric(vertical: 8),
                      child: Text('회원가입'),
                    ),
                  ),
                  const SizedBox(height: 12),
                  OutlinedButton(
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(builder: (_) => SignUpScreen(state: state, mode: AuthMode.logIn)),
                    ),
                    child: const Padding(
                      padding: EdgeInsets.symmetric(vertical: 8),
                      child: Text('로그인'),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
