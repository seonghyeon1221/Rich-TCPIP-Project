import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/nav.dart';
import '../theme.dart';
import '../widgets/stat_widgets.dart';
import 'devices_screen.dart';

/// 설정 > 계정 관리: 비밀번호 변경 · 로그인된 기기 · 회원 탈퇴
class AccountScreen extends StatelessWidget {
  const AccountScreen({super.key, required this.state});

  final AppState state;

  void open(BuildContext context, Widget w) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => w));

  @override
  Widget build(BuildContext context) {
    final nickname = '${state.me['nickname'] ?? state.user['nickname'] ?? ''}';
    return Scaffold(
      appBar: AppBar(title: const Text('계정 관리')),
      body: ListView(
        children: [
          ListTile(
            leading: const Icon(Icons.person_outline),
            title: Text(nickname.isEmpty ? '내 계정' : nickname),
            subtitle: const Text('가입할 때 정한 닉네임이에요'),
          ),
          const Divider(height: 1),
          ListTile(
            leading: const Icon(Icons.lock_outline),
            title: const Text('비밀번호 변경'),
            subtitle: const Text('바꾸면 이 기기를 뺀 다른 기기는 로그아웃돼요'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => open(context, const ChangePasswordScreen()),
          ),
          ListTile(
            leading: const Icon(Icons.devices_outlined),
            title: const Text('로그인된 기기'),
            subtitle: const Text('로그인된 기기 확인 · 다른 기기 로그아웃'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => open(context, const DevicesScreen()),
          ),
          const Divider(height: 32),
          ListTile(
            leading: Icon(Icons.person_remove_outlined, color: AppColors.danger),
            title: Text('회원 탈퇴', style: TextStyle(color: AppColors.danger)),
            subtitle: const Text('개인정보를 지우고 계정을 없애요'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => open(context, DeleteAccountScreen(state: state)),
          ),
        ],
      ),
    );
  }
}

/// 비밀번호 변경 (현재 비밀번호 확인 → 새 비밀번호 두 번)
class ChangePasswordScreen extends StatefulWidget {
  const ChangePasswordScreen({super.key});

  @override
  State<ChangePasswordScreen> createState() => _ChangePasswordScreenState();
}

class _ChangePasswordScreenState extends State<ChangePasswordScreen> {
  final formKey = GlobalKey<FormState>();
  final current = TextEditingController();
  final next = TextEditingController();
  final next2 = TextEditingController();
  bool busy = false;
  String? error;

  @override
  void dispose() {
    current.dispose();
    next.dispose();
    next2.dispose();
    super.dispose();
  }

  String? validateNew(String? v) {
    final s = v ?? '';
    if (s.length < 8) return '8자 이상이어야 해요.';
    if (s.length > 64) return '64자 이하여야 해요.';
    if (!RegExp(r'[A-Za-z]').hasMatch(s) || !RegExp(r'\d').hasMatch(s)) return '영문과 숫자를 모두 넣어 주세요.';
    return null;
  }

  Future<void> submit() async {
    if (!formKey.currentState!.validate() || busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final res = await Api.i.call('PUT', '/me/password', body: <String, dynamic>{
        'currentPassword': current.text,
        'newPassword': next.text,
      });
      if (!mounted) return;
      final n = (res['loggedOutDevices'] as num?)?.toInt() ?? 0;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(n > 0 ? '비밀번호를 바꿨어요. 다른 기기 $n대는 로그아웃됐어요.' : '비밀번호를 바꿨어요.')),
      );
      Navigator.of(context).pop();
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.card,
      appBar: AppBar(backgroundColor: AppColors.card, title: const Text('비밀번호 변경')),
      body: SafeArea(
        child: Form(
          key: formKey,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              TextFormField(
                controller: current,
                obscureText: true,
                decoration: const InputDecoration(labelText: '현재 비밀번호'),
                validator: (v) => (v == null || v.isEmpty) ? '현재 비밀번호를 입력해 주세요.' : null,
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: next,
                obscureText: true,
                decoration: const InputDecoration(labelText: '새 비밀번호', helperText: '8자 이상, 영문과 숫자를 모두 포함'),
                validator: validateNew,
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: next2,
                obscureText: true,
                decoration: const InputDecoration(labelText: '새 비밀번호 확인'),
                validator: (v) => v != next.text ? '새 비밀번호가 서로 달라요.' : null,
              ),
              if (error != null) ...[
                const SizedBox(height: 12),
                Text(error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
              ],
              const SizedBox(height: 16),
              FilledButton(
                onPressed: busy ? null : submit,
                child: Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Text(busy ? '바꾸는 중…' : '비밀번호 바꾸기')),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 회원 탈퇴: 무엇이 지워지고 무엇이 남는지 먼저 보여 주고, 비밀번호를 한 번 더 확인한다.
class DeleteAccountScreen extends StatefulWidget {
  const DeleteAccountScreen({super.key, required this.state});

  final AppState state;

  @override
  State<DeleteAccountScreen> createState() => _DeleteAccountScreenState();
}

class _DeleteAccountScreenState extends State<DeleteAccountScreen> {
  final password = TextEditingController();
  bool understood = false;
  bool busy = false;
  String? error;

  @override
  void dispose() {
    password.dispose();
    super.dispose();
  }

  Widget bullet(String text) => Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('•  '),
            Expanded(child: Text(text, style: const TextStyle(height: 1.4))),
          ],
        ),
      );

  Future<void> submit() async {
    if (busy || !understood) return;
    if (password.text.isEmpty) {
      setState(() => error = '비밀번호를 입력해 주세요.');
      return;
    }
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('정말 탈퇴할까요?'),
        content: const Text('탈퇴하면 되돌릴 수 없어요.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('아니오')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('탈퇴하기'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await Api.i.call('DELETE', '/me', body: <String, dynamic>{'password': password.text, 'confirm': true});
      if (!mounted) return;
      final nav = Navigator.of(context);
      await widget.state.forgetSession(); // 서버에서 이미 이 기기의 로그인을 지웠으므로 이 기기에서만 정리
      nav.popUntil((r) => r.isFirst);
      messengerKey.currentState?.showSnackBar(const SnackBar(content: Text('탈퇴했어요. 그동안 이용해 주셔서 고맙습니다.')));
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final points = widget.state.me['points'];
    return Scaffold(
      backgroundColor: AppColors.card,
      appBar: AppBar(backgroundColor: AppColors.card, title: const Text('회원 탈퇴')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Text('탈퇴하기 전에 확인해 주세요', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
            const SizedBox(height: 12),
            const Text('바로 지워져요', style: TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 6),
            bullet('이름, 본인인증 정보, 비밀번호, 기기·알림 정보'),
            bullet('차단 목록, 단골 도우미 목록, 내가 보낸 채팅'),
            bullet('내가 올린 요청의 위치와 상세 설명 (대기 중인 요청은 취소돼요)'),
            bullet('남은 포인트 ${fmtP(points)}P (환전·복구할 수 없어요)'),
            const SizedBox(height: 10),
            const Text('익명으로 남아요', style: TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 6),
            bullet('도움 완료 기록, 포인트 내역, 후기, 신고 기록 — 상대방의 기록과 분쟁 확인을 위해 닉네임이 "탈퇴회원"으로 바뀐 채 남아요.'),
            const SizedBox(height: 10),
            Text(
              '진행 중인 도움이나 처리 중인 환전이 있으면 먼저 끝내야 탈퇴할 수 있어요. 탈퇴한 뒤 같은 정보로 다시 가입할 수는 있지만 이전 기록은 이어지지 않아요.',
              style: TextStyle(fontSize: 13, color: AppColors.inkSoft, height: 1.4),
            ),
            const SizedBox(height: 16),
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              controlAffinity: ListTileControlAffinity.leading,
              value: understood,
              onChanged: (v) => setState(() => understood = v == true),
              title: const Text('위 내용을 모두 확인했어요', style: TextStyle(fontSize: 14)),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: password,
              obscureText: true,
              decoration: const InputDecoration(labelText: '비밀번호 확인'),
            ),
            if (error != null) ...[
              const SizedBox(height: 12),
              Text(error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
            ],
            const SizedBox(height: 16),
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
              onPressed: busy || !understood ? null : submit,
              child: Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Text(busy ? '처리 중…' : '탈퇴하기')),
            ),
          ],
        ),
      ),
    );
  }
}
