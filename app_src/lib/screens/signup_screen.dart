import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/store.dart';
import '../theme.dart';
import '../widgets/ui.dart';

enum AuthMode { signUp, logIn }

/// 회원가입 / 로그인 화면 (mode 로 구분).
///  - 회원가입: 본인인증(모의) → 닉네임 → 가입. 가입하면 바로 자동 로그인 상태가 된다.
///  - 로그인  : 본인인증(모의)만으로 기존 계정에 로그인 (앱 재설치/기기 변경). 성별/닉네임은 묻지 않는다.
class SignUpScreen extends StatefulWidget {
  const SignUpScreen({super.key, required this.state, this.mode = AuthMode.signUp});

  final AppState state;
  final AuthMode mode;

  @override
  State<SignUpScreen> createState() => _SignUpScreenState();
}

class _SignUpScreenState extends State<SignUpScreen> {
  final formKey = GlobalKey<FormState>();
  final name = TextEditingController();
  final birth = TextEditingController();
  final phone = TextEditingController();
  final nickname = TextEditingController();
  Set<String> gender = {};
  bool busy = false;
  String? error;
  bool notRegistered = false; // 로그인했는데 가입 정보가 없을 때 → 회원가입 안내

  bool get isLogin => widget.mode == AuthMode.logIn;

  @override
  void dispose() {
    name.dispose();
    birth.dispose();
    phone.dispose();
    nickname.dispose();
    super.dispose();
  }

  Future<void> submit() async {
    if (!formKey.currentState!.validate()) return;
    if (!isLogin && gender.isEmpty) {
      setState(() => error = '성별을 선택해 주세요.');
      return;
    }
    setState(() {
      busy = true;
      error = null;
      notRegistered = false;
    });
    try {
      // 1) 본인인증 (지금은 모의: 입력값을 그대로 인증 토큰으로 바꿔 줌)
      final v = await Api.i.open('POST', '/auth/verify-identity', body: {
        'name': name.text.trim(),
        'birth': birth.text.trim(),
        'phone': phone.text.trim(),
        // 로그인에서는 성별을 묻지 않는다. 서버는 M/F 를 요구하지만 이미 가입된 사람은 저장된 성별을 쓰고 이 값은 무시한다.
        'gender': isLogin ? 'M' : gender.first,
      });
      if (isLogin && v['alreadyRegistered'] != true) {
        if (mounted) {
          setState(() {
            notRegistered = true;
            error = '가입된 정보가 없어요. 회원가입을 먼저 해 주세요.';
          });
        }
        return;
      }
      if (v['alreadyRegistered'] == true) {
        // 로그인이거나, 앱을 다시 설치했거나 기기를 바꾼 경우: 같은 본인인증으로 기존 계정에 로그인
        if (!mounted) return;
        final ok = await confirmRecover();
        if (ok != true) {
          if (mounted && !isLogin) setState(() => error = '이미 가입된 사용자예요. 기존 계정으로 로그인하려면 다시 시도해 주세요.');
          return;
        }
        final rec = await Api.i.open('POST', '/auth/recover', body: {
          'verificationToken': v['verificationToken'],
          'deviceUuid': Store.deviceUuid,
        });
        await widget.state.completeRecovery(rec);
        if (!mounted) return;
        Navigator.of(context).popUntil((route) => route.isFirst);
        return;
      }
      if (nickname.text.trim().isEmpty) {
        throw ApiException(400, 'VALIDATION', '닉네임을 입력해 주세요.');
      }
      // 2) 가입 + 이 기기 등록 → 토큰 발급
      final r = await Api.i.open('POST', '/auth/register', body: {
        'verificationToken': v['verificationToken'],
        'nickname': nickname.text.trim(),
        'deviceUuid': Store.deviceUuid,
      });
      await widget.state.completeRegistration(r);
      if (!mounted) return;
      Navigator.of(context).popUntil((route) => route.isFirst);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<bool?> confirmRecover() {
    return showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(isLogin ? '로그인할까요?' : '이미 가입된 계정이에요'),
        content: const Text('이 기기에서 기존 계정으로 로그인할까요?\n\n보안을 위해 다른 기기에서의 로그인은 해제돼요. 닉네임, 포인트, 등급은 그대로예요.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('취소')),
          FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('로그인')),
        ],
      ),
    );
  }

  String? Function(String?) pattern(RegExp re, String msg) =>
      (v) => (v == null || !re.hasMatch(v.trim())) ? msg : null;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(isLogin ? '로그인' : '회원가입')),
      body: SafeArea(
        child: Form(
          key: formKey,
          child: ListView(
            padding: const EdgeInsets.all(20),
            children: [
              HeroIcon(icon: isLogin ? Icons.login_rounded : Icons.person_add_alt_1_rounded, size: 72),
              const SizedBox(height: 16),
              Text(
                isLogin
                    ? '가입할 때 인증한 이름·생년월일·전화번호를 입력하면 기존 계정으로 로그인해요.\n'
                        '(지금은 모의 본인인증입니다.)'
                    : '지금은 모의 본인인증입니다. 실제 서비스에서는 인증 업체(PASS 등)로 대체됩니다.\n'
                        '성별은 최초 본인인증으로 확정되며 이후 변경할 수 없습니다.',
                style: const TextStyle(fontSize: 13, color: AppColors.inkSoft, height: 1.5),
              ),
              const SizedBox(height: 16),
              TextFormField(
                controller: name,
                decoration: const InputDecoration(labelText: '이름'),
                validator: pattern(RegExp(r'^[가-힣A-Za-z]{2,20}$'), '한글/영문 2~20자'),
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: birth,
                keyboardType: TextInputType.number,
                maxLength: 8,
                decoration: const InputDecoration(labelText: '생년월일 (YYYYMMDD)', counterText: ''),
                validator: pattern(RegExp(r'^\d{8}$'), '숫자 8자리 (예: 20050315)'),
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: phone,
                keyboardType: TextInputType.phone,
                decoration: const InputDecoration(labelText: '전화번호'),
                validator: pattern(RegExp(r'^01[016789]-?\d{3,4}-?\d{4}$'), '예: 01012345678'),
              ),
              if (!isLogin) ...[
                const SizedBox(height: 12),
                SegmentedButton<String>(
                  emptySelectionAllowed: true,
                  segments: const [
                    ButtonSegment(value: 'M', label: Text('남성')),
                    ButtonSegment(value: 'F', label: Text('여성')),
                  ],
                  selected: gender,
                  onSelectionChanged: (s) => setState(() => gender = s),
                ),
                const SizedBox(height: 12),
                TextFormField(
                  controller: nickname,
                  decoration: const InputDecoration(
                    labelText: '닉네임 (한글/영문/숫자/_ 2~12자)',
                  ),
                  validator: pattern(RegExp(r'^[가-힣A-Za-z0-9_]{2,12}$'), '한글/영문/숫자/_ 2~12자'),
                ),
              ],
              if (error != null) ...[
                const SizedBox(height: 12),
                Text(error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
                if (notRegistered)
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton(
                      onPressed: () => Navigator.of(context).pushReplacement(
                        MaterialPageRoute<void>(builder: (_) => SignUpScreen(state: widget.state)),
                      ),
                      child: const Text('회원가입 하러 가기'),
                    ),
                  ),
              ],
              const SizedBox(height: 20),
              FilledButton(
                onPressed: busy ? null : submit,
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Text(busy ? '처리 중…' : (isLogin ? '인증하고 로그인' : '인증하고 가입하기')),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
