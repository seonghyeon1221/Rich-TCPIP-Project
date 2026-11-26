import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/device_name.dart';
import '../services/store.dart';
import '../theme.dart';
import 'legal_screen.dart';

enum AuthMode { signUp, logIn }

/// 회원가입 / 로그인 화면 (mode 로 구분).
///  - 회원가입: 본인인증(모의) → 닉네임 → 비밀번호 → 가입. 가입하면 바로 자동 로그인 상태가 된다.
///  - 로그인  : 본인인증(모의) + 비밀번호로 기존 계정에 로그인 (앱 재설치/기기 변경). 성별/닉네임은 묻지 않는다.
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
  final password = TextEditingController();
  final password2 = TextEditingController();
  bool showPw = false;
  Set<String> gender = {};
  bool busy = false;
  String? error;
  bool notRegistered = false; // 로그인했는데 가입 정보가 없을 때 → 회원가입 안내

  // 약관 동의 (회원가입에서만). 문서는 서버에서 받아 오고, 끝까지 읽은 문서만 동의할 수 있다.
  List<LegalDoc>? docs;
  String? docsError;
  final Set<String> agreed = {}; // 동의한 문서 id
  bool age14 = false;

  bool get isLogin => widget.mode == AuthMode.logIn;

  @override
  void initState() {
    super.initState();
    if (!isLogin) loadDocs();
  }

  Future<void> loadDocs() async {
    setState(() => docsError = null);
    try {
      final d = await LegalDoc.fetchAll();
      if (mounted) setState(() => docs = d);
    } on ApiException catch (e) {
      if (mounted) setState(() => docsError = e.message);
    }
  }

  /// 문서를 열어 끝까지 읽고 동의하면 true
  Future<bool> readAndAgree(LegalDoc d) async {
    final ok = await Navigator.of(context).push<bool>(
      MaterialPageRoute<bool>(builder: (_) => LegalDocScreen(doc: d, requireRead: true)),
    );
    if (ok == true && mounted) setState(() => agreed.add(d.id));
    return ok == true;
  }

  bool get requiredDone {
    final d = docs;
    if (d == null) return false;
    return d.where((x) => x.isRequired).every((x) => agreed.contains(x.id)) && age14;
  }

  bool get allChecked {
    final d = docs;
    if (d == null || d.isEmpty) return false;
    return d.every((x) => agreed.contains(x.id)) && age14;
  }

  /// 전체 동의: 아직 안 읽은 문서를 하나씩 열어 준다. 중간에 닫으면 거기서 멈춘다.
  Future<void> toggleAll(bool? on) async {
    final d = docs;
    if (d == null) return;
    if (on != true) {
      setState(() {
        agreed.clear();
        age14 = false;
      });
      return;
    }
    for (final x in d) {
      if (agreed.contains(x.id)) continue;
      if (!await readAndAgree(x)) return;
    }
    if (mounted) setState(() => age14 = true);
  }

  Widget consentSection() {
    final d = docs;
    if (docsError != null) {
      return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('약관을 불러오지 못했어요. $docsError', style: TextStyle(color: Theme.of(context).colorScheme.error)),
        TextButton(onPressed: loadDocs, child: const Text('다시 불러오기')),
      ]);
    }
    if (d == null) {
      return const Padding(padding: EdgeInsets.all(12), child: Center(child: CircularProgressIndicator()));
    }
    return Container(
      decoration: BoxDecoration(color: AppColors.card2, borderRadius: BorderRadius.circular(kRadius)),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Column(children: [
          CheckboxListTile(
            value: allChecked,
            onChanged: toggleAll,
            controlAffinity: ListTileControlAffinity.leading,
            title: const Text('전체 동의', style: TextStyle(fontWeight: FontWeight.w700, fontSize: AppType.body)),
            subtitle: const Text('누르면 약관을 차례로 열어 드려요. 끝까지 읽어야 동의돼요.', style: TextStyle(fontSize: AppType.micro)),
          ),
          Divider(height: 1, indent: Gap.lg, endIndent: Gap.lg, color: AppColors.line),
          for (final x in d)
            CheckboxListTile(
              value: agreed.contains(x.id),
              controlAffinity: ListTileControlAffinity.leading,
              // 읽지 않은 문서는 체크할 수 없고, 누르면 문서가 열린다
              onChanged: (v) async {
                if (v == true) {
                  await readAndAgree(x);
                } else {
                  setState(() => agreed.remove(x.id));
                }
              },
              title: Text('[${x.isRequired ? '필수' : '선택'}] ${x.title}', style: const TextStyle(fontSize: 14)),
              secondary: TextButton(
                onPressed: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(builder: (_) => LegalDocScreen(doc: x)),
                ),
                child: const Text('보기'),
              ),
            ),
          CheckboxListTile(
            value: age14,
            onChanged: (v) => setState(() => age14 = v == true),
            controlAffinity: ListTileControlAffinity.leading,
            title: const Text('[필수] 만 14세 이상입니다', style: TextStyle(fontSize: 14)),
          ),
        ]),
      ),
    );
  }

  @override
  void dispose() {
    name.dispose();
    birth.dispose();
    phone.dispose();
    nickname.dispose();
    password.dispose();
    password2.dispose();
    super.dispose();
  }

  Future<void> submit() async {
    if (!formKey.currentState!.validate()) return;
    if (!isLogin && gender.isEmpty) {
      setState(() => error = '성별을 선택해 주세요.');
      return;
    }
    if (!isLogin && !requiredDone) {
      setState(() => error = docs == null ? '약관을 불러오는 중이에요. 잠시 후 다시 눌러 주세요.' : '필수 약관을 모두 읽고 동의해 주세요.');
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
        final rec = await recoverWithDeviceLimit(v['verificationToken']);
        if (rec == null) return; // 기기 선택을 취소함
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
        'deviceName': currentDeviceName(),
        'password': password.text,
        'consents': {
          for (final x in docs ?? <LegalDoc>[])
            if (x.id != 'marketing') x.id: x.version,
          'age14': true,
          'marketing': agreed.contains('marketing'),
        },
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

  /// 로그인(recover). 이미 최대 대수만큼 로그인돼 있으면 서버가 기기 목록을 돌려주고(DEVICE_LIMIT),
  /// 사용자가 하나를 골라 로그아웃시키면 그 기기를 대신해 로그인한다.
  Future<Map<String, dynamic>?> recoverWithDeviceLimit(Object? verificationToken, {int? replaceDeviceId}) async {
    try {
      return await Api.i.open('POST', '/auth/recover', body: {
        'verificationToken': verificationToken,
        'deviceUuid': Store.deviceUuid,
        'deviceName': currentDeviceName(),
        'password': password.text,
        if (replaceDeviceId != null) 'replaceDeviceId': replaceDeviceId,
      });
    } on ApiException catch (e) {
      if (e.code != 'DEVICE_LIMIT' || !mounted) rethrow;
      final raw = e.extra['devices'];
      final list = raw is List ? raw.map((x) => asMap(x)).toList() : <Map<String, dynamic>>[];
      final pick = await pickDeviceToLogout(e.message, list);
      if (pick == null) return null;
      return recoverWithDeviceLimit(verificationToken, replaceDeviceId: pick);
    }
  }

  Future<int?> pickDeviceToLogout(String message, List<Map<String, dynamic>> list) {
    return showDialog<int>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('로그아웃할 기기 선택'),
        content: SizedBox(
          width: double.maxFinite,
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(message, style: const TextStyle(fontSize: 13, height: 1.4)),
            const SizedBox(height: 8),
            for (final d in list)
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.smartphone),
                title: Text('${d['name']}'),
                subtitle: Text('마지막 접속 ${d['lastSeenAt'] ?? '-'}'),
                onTap: () => Navigator.of(ctx).pop((d['id'] as num).toInt()),
              ),
          ]),
        ),
        actions: [TextButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('취소'))],
      ),
    );
  }

  Future<bool?> confirmRecover() {
    return showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(isLogin ? '로그인할까요?' : '이미 가입된 계정이에요'),
        content: const Text('이 기기에서 기존 계정으로 로그인할까요?\n\n다른 기기의 로그인은 그대로 유지돼요. 계정당 최대 3대까지 로그인할 수 있고, 닉네임·포인트·등급도 그대로예요.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('취소')),
          FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('로그인')),
        ],
      ),
    );
  }

  String? Function(String?) pattern(RegExp re, String msg) =>
      (v) => (v == null || !re.hasMatch(v.trim())) ? msg : null;

  /// 가입할 때만 규칙을 검사한다 (로그인 때는 규칙 힌트를 주지 않음)
  String? checkNewPassword(String? v) {
    final t = v ?? '';
    if (t.length < 8) return '8자 이상 입력해 주세요';
    if (t.length > 64) return '64자 이하로 입력해 주세요';
    if (!RegExp(r'[A-Za-z]').hasMatch(t) || !RegExp(r'\d').hasMatch(t)) return '영문과 숫자를 모두 넣어 주세요';
    return null;
  }

  Widget passwordField(TextEditingController c, String label, String? Function(String?) validator) {
    return TextFormField(
      controller: c,
      obscureText: !showPw,
      autocorrect: false,
      enableSuggestions: false,
      keyboardType: TextInputType.visiblePassword,
      decoration: InputDecoration(
        labelText: label,
        suffixIcon: IconButton(
          tooltip: showPw ? '숨기기' : '보기',
          icon: Icon(showPw ? Icons.visibility_off_outlined : Icons.visibility_outlined),
          onPressed: () => setState(() => showPw = !showPw),
        ),
      ),
      validator: validator,
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.card,
      appBar: AppBar(backgroundColor: AppColors.card, title: Text(isLogin ? '로그인' : '회원가입')),
      body: SafeArea(
        child: Form(
          key: formKey,
          child: ListView(
            padding: const EdgeInsets.fromLTRB(Gap.xxl, Gap.sm, Gap.xxl, Gap.xxl),
            children: [
              Text(
                isLogin ? '다시 만나서 반가워요' : '본인인증 정보를\n입력해 주세요',
                style: TextStyle(fontSize: AppType.h1 + 2, height: 1.35, fontWeight: FontWeight.w700, color: AppColors.ink, letterSpacing: -0.6),
              ),
              const SizedBox(height: Gap.sm),
              Text(
                isLogin
                    ? '가입할 때 인증한 이름·생년월일·전화번호와 비밀번호를 입력하면 기존 계정으로 로그인해요.\n'
                        '(지금은 모의 본인인증입니다.)'
                    : '지금은 모의 본인인증입니다. 실제 서비스에서는 인증 업체(PASS 등)로 대체됩니다.\n'
                        '성별은 최초 본인인증으로 확정되며 이후 변경할 수 없습니다.',
                style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft, height: 1.55),
              ),
              const SizedBox(height: Gap.xxl),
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
              const SizedBox(height: 12),
              passwordField(
                password,
                isLogin ? '비밀번호' : '비밀번호 (영문+숫자 8자 이상)',
                isLogin ? (v) => (v == null || v.isEmpty) ? '비밀번호를 입력해 주세요' : null : checkNewPassword,
              ),
              if (!isLogin) ...[
                const SizedBox(height: 12),
                passwordField(password2, '비밀번호 확인', (v) => v != password.text ? '비밀번호가 서로 달라요' : null),
              ],
              if (isLogin) ...[
                const SizedBox(height: 8),
                Text(
                  '비밀번호 기능이 생기기 전에 가입했다면, 지금 입력하는 비밀번호가 새 비밀번호로 저장돼요 (영문+숫자 8자 이상).',
                  style: TextStyle(fontSize: 12, color: AppColors.inkSoft, height: 1.4),
                ),
              ],
              if (!isLogin) ...[
                const SizedBox(height: 20),
                consentSection(),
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
                  child: Text(busy ? '처리 중…' : (isLogin ? '로그인' : '인증하고 가입하기')),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
