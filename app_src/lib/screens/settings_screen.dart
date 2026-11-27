import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/push.dart';
import '../services/store.dart';
import '../theme.dart';
import '../widgets/bell_button.dart';
import '../widgets/server_dialog.dart';
import '../widgets/join_group.dart';
import '../widgets/ui.dart';
import 'account_screen.dart';
import 'blocks_screen.dart';
import 'legal_screen.dart';
import 'notification_settings_screen.dart';
import 'wifi_groups_screen.dart';

/// 설정 탭: 계정 관리(비밀번호·기기·탈퇴) · 알림 · 개인정보 및 안전 · 앱(화면 모드·개발자 옵션) · 로그아웃
class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key, required this.state});

  final AppState state;

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  static const String appVersion = '0.9.0';

  AppState get state => widget.state;

  @override
  void initState() {
    super.initState();
    state.addListener(refresh); // 내 정보(닉네임)가 늦게 도착해도 반영
  }

  @override
  void dispose() {
    state.removeListener(refresh);
    super.dispose();
  }

  void refresh() {
    if (mounted) setState(() {});
  }

  void push(BuildContext context, Widget w) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => w));

  Future<void> confirmLogout(BuildContext context) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('로그아웃할까요?'),
        content: const Text('이 기기에서만 로그아웃돼요. 다시 로그인하려면 본인인증과 비밀번호가 필요해요.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('취소')),
          FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('로그아웃')),
        ],
      ),
    );
    if (ok == true) await state.logout();
  }

  /// 화면 모드 고르기: 기기 설정 따라가기 / 라이트 / 다크
  Future<void> pickThemeMode(BuildContext context) async {
    final picked = await showDialog<ThemeMode>(
      context: context,
      builder: (ctx) => SimpleDialog(
        title: const Text('화면 모드'),
        children: [
          for (final m in const [ThemeMode.system, ThemeMode.light, ThemeMode.dark])
            ListTile(
              leading: Icon(
                ThemeController.mode.value == m ? Icons.check_circle : Icons.circle_outlined,
                color: ThemeController.mode.value == m ? AppColors.accent : AppColors.inkSoft,
              ),
              title: Text(ThemeController.label(m)),
              onTap: () => Navigator.of(ctx).pop(m),
            ),
        ],
      ),
    );
    if (picked != null) await ThemeController.set(picked);
  }

  @override
  Widget build(BuildContext context) {
    final nickname = '${state.me['nickname'] ?? state.user['nickname'] ?? ''}';
    return Scaffold(
      appBar: AppBar(title: const Text('설정'), actions: const [BellButton()]),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.sm, Gap.lg, Gap.xxxl),
        children: [
          MenuGroup(
            title: '계정',
            children: [
              ListTile(
                leading: const Icon(Icons.person_outline_rounded),
                title: Text(nickname.isEmpty ? '내 계정' : nickname),
                subtitle: const Text('가입할 때 정한 닉네임이에요'),
              ),
              ListTile(
                leading: const Icon(Icons.manage_accounts_outlined),
                title: const Text('계정 관리'),
                subtitle: const Text('비밀번호 변경 · 로그인된 기기 · 회원 탈퇴'),
                trailing: Icon(Icons.chevron_right_rounded, color: AppColors.inkMute),
                onTap: () => push(context, AccountScreen(state: state)),
              ),
            ],
          ),
          MenuGroup(
            title: 'Wi-Fi 그룹',
            children: [
              ListTile(
                leading: const Icon(Icons.wifi_rounded),
                title: const Text('내 Wi-Fi 그룹'),
                subtitle: Text(state.isMember ? '지금: ${state.group['name'] ?? ''}' : '지금 Wi-Fi 의 그룹에 아직 가입하지 않았어요'),
                trailing: Icon(Icons.chevron_right_rounded, color: AppColors.inkMute),
                onTap: () => push(context, WifiGroupsScreen(state: state)),
              ),
              if (state.isMember)
                ListTile(
                  leading: Icon(Icons.logout_rounded, color: AppColors.danger),
                  title: Text('이 그룹에서 나가기', style: TextStyle(color: AppColors.danger)),
                  subtitle: const Text('포인트·등급·기프티콘은 그대로 남아요'),
                  onTap: () => confirmLeaveGroup(context, state),
                )
              else
                ListTile(
                  leading: Icon(Icons.group_add_rounded, color: AppColors.accent),
                  title: Text('이 Wi-Fi 그룹에 가입하기', style: TextStyle(color: AppColors.accent, fontWeight: FontWeight.w600)),
                  onTap: () => showJoinGroupSheet(context, state),
                ),
            ],
          ),
          MenuGroup(
            title: '알림',
            children: [
              ListTile(
                leading: const Icon(Icons.notifications_none_rounded),
                title: const Text('알림 설정'),
                subtitle: const Text('받을 도움 요청 카테고리 고르기'),
                trailing: Icon(Icons.chevron_right_rounded, color: AppColors.inkMute),
                onTap: () => push(context, const NotificationSettingsScreen()),
              ),
              ValueListenableBuilder<String>(
                valueListenable: Push.i.status,
                builder: (context, text, _) => ListTile(
                  leading: const Icon(Icons.phone_iphone_rounded),
                  title: const Text('푸시 알림 상태'),
                  subtitle: Text(text),
                  trailing: TextButton(
                    onPressed: () => Push.i.enable(recheck: true),
                    child: const Text('다시 확인'),
                  ),
                ),
              ),
            ],
          ),
          MenuGroup(
            title: '개인정보 및 안전',
            children: [
              ListTile(
                leading: const Icon(Icons.block_rounded),
                title: const Text('차단 관리'),
                trailing: Icon(Icons.chevron_right_rounded, color: AppColors.inkMute),
                onTap: () => push(context, const BlocksScreen()),
              ),
              ListTile(
                leading: const Icon(Icons.description_outlined),
                title: const Text('약관 및 정책'),
                subtitle: const Text('이용약관 · 개인정보 처리방침 · 위치기반서비스 이용약관'),
                trailing: Icon(Icons.chevron_right_rounded, color: AppColors.inkMute),
                onTap: () => push(context, const LegalListScreen()),
              ),
            ],
          ),
          MenuGroup(
            title: '앱',
            children: [
              ValueListenableBuilder<ThemeMode>(
                valueListenable: ThemeController.mode,
                builder: (context, mode, _) => ListTile(
                  leading: const Icon(Icons.contrast_rounded),
                  title: const Text('화면 모드'),
                  subtitle: Text(ThemeController.label(mode)),
                  trailing: Icon(Icons.chevron_right_rounded, color: AppColors.inkMute),
                  onTap: () => pickThemeMode(context),
                ),
              ),
              ListTile(
                leading: const Icon(Icons.info_outline_rounded),
                title: const Text('앱 버전'),
                trailing: Text(appVersion, style: TextStyle(color: AppColors.inkSoft, fontSize: AppType.sub)),
              ),
              // 개발·시연용 설정은 접어 둔다 (일반 사용자에게는 필요 없는 항목)
              Theme(
                data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
                child: ExpansionTile(
                  tilePadding: const EdgeInsets.symmetric(horizontal: Gap.page),
                  leading: const Icon(Icons.code_rounded),
                  title: const Text('개발자 옵션'),
                  subtitle: const Text('서버 주소 등 시연용 설정'),
                  children: [
                    ListTile(
                      leading: const Icon(Icons.dns_outlined),
                      title: const Text('서버 주소'),
                      subtitle: Text(Store.serverUrl),
                      trailing: Icon(Icons.chevron_right_rounded, color: AppColors.inkMute),
                      onTap: Store.serverFixed // 크롬으로 서버 주소에서 열었으면 바꿀 수 없다 (그 주소가 곧 서버)
                          ? null
                          : () async {
                              await showServerDialog(context);
                              refresh();
                            },
                    ),
                  ],
                ),
              ),
            ],
          ),
          MenuGroup(
            children: [
              ListTile(
                leading: Icon(Icons.logout_rounded, color: AppColors.danger),
                title: Text('로그아웃', style: TextStyle(color: AppColors.danger)),
                onTap: () => confirmLogout(context),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
