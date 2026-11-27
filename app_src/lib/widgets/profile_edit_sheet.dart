import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../app_state.dart';
import '../screens/premium_screen.dart';
import '../services/api.dart';
import '../services/realtime.dart';
import '../theme.dart';
import 'emoji_picker.dart';
import 'ui.dart';

/// 내 프로필 편집 (내 정보에서 닉네임/사진을 누르면 아래에서 올라온다)
///  - 프로필 사진 바꾸기·지우기 (512px 로 줄여서 올린다)
///  - 닉네임 바꾸기: 30일에 한 번 (서버가 다음 가능 날짜를 알려 준다)
///  - 프리미엄이면 움짤 이모티콘도 여기서 바로 고른다
Future<void> showProfileEditSheet(BuildContext context, AppState state) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    backgroundColor: AppColors.bg,
    builder: (_) => _ProfileEditSheet(state: state),
  );
}

class _ProfileEditSheet extends StatefulWidget {
  const _ProfileEditSheet({required this.state});

  final AppState state;

  @override
  State<_ProfileEditSheet> createState() => _ProfileEditSheetState();
}

class _ProfileEditSheetState extends State<_ProfileEditSheet> {
  static final _nickRe = RegExp(r'^[가-힣A-Za-z0-9_]{2,12}$');

  late final TextEditingController nickCtrl = TextEditingController(text: '${widget.state.me['nickname'] ?? ''}');
  bool busy = false;
  String? nickError;
  Map<String, dynamic>? premiumInfo; // 이모티콘 목록 (프리미엄일 때만 불러온다)

  AppState get state => widget.state;
  Map<String, dynamic> get me => state.me;
  bool get isPremium => asMap(me['premium'])['active'] == true;

  @override
  void initState() {
    super.initState();
    state.addListener(_onState);
    nickCtrl.addListener(() => setState(() => nickError = null));
    if (isPremium) _loadEmojis();
  }

  @override
  void dispose() {
    state.removeListener(_onState);
    nickCtrl.dispose();
    super.dispose();
  }

  void _onState() {
    if (mounted) setState(() {});
  }

  void toast(String m) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));
  }

  Future<void> _loadEmojis() async {
    try {
      final res = await Api.i.call('GET', '/premium');
      if (mounted) setState(() => premiumInfo = res);
    } on ApiException {
      // 이모티콘 목록을 못 불러와도 나머지 편집은 된다
    }
  }

  /// 바뀐 내 정보를 바로 모든 화면에 반영 (내 정보 + 목록·랭킹의 내 이름/사진)
  Future<void> _refreshEverywhere() async {
    await state.loadMe();
    Realtime.i.requestChanged();
  }

  // ---------------------------------------------------------------- 사진
  Future<void> pickPhoto(ImageSource source) async {
    if (busy) return;
    final XFile? file;
    try {
      file = await ImagePicker().pickImage(source: source, maxWidth: 512, maxHeight: 512, imageQuality: 85);
    } catch (_) {
      toast('사진을 열 수 없어요. 사진 접근 권한을 확인해 주세요.');
      return;
    }
    if (file == null) return; // 고르지 않고 닫음
    setState(() => busy = true);
    try {
      final bytes = await file.readAsBytes();
      if (bytes.length > 2 * 1024 * 1024) {
        toast('사진이 너무 커요 (2MB 이하).');
        return;
      }
      final mime = file.mimeType ?? _mimeOf(file.name);
      await Api.i.upload('PUT', '/me/avatar', bytes, contentType: mime);
      await _refreshEverywhere();
      toast('프로필 사진을 바꿨어요.');
    } on ApiException catch (e) {
      toast(e.message);
    } catch (e) {
      // 사진 파일을 읽지 못한 경우 등 — 조용히 끝나지 않게 이유를 보여 준다
      toast('사진을 올리지 못했어요. 다른 사진으로 다시 시도해 주세요.');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  String _mimeOf(String name) {
    final n = name.toLowerCase();
    if (n.endsWith('.png')) return 'image/png';
    if (n.endsWith('.webp')) return 'image/webp';
    return 'image/jpeg';
  }

  Future<void> removePhoto() async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await Api.i.call('DELETE', '/me/avatar');
      await _refreshEverywhere();
      toast('프로필 사진을 지웠어요.');
    } on ApiException catch (e) {
      toast(e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  void photoMenu() {
    final hasPhoto = me['avatarUrl'] is String;
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: const Text('앨범에서 고르기'),
              onTap: () {
                Navigator.of(ctx).pop();
                pickPhoto(ImageSource.gallery);
              },
            ),
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined),
              title: const Text('사진 찍기'),
              onTap: () {
                Navigator.of(ctx).pop();
                pickPhoto(ImageSource.camera);
              },
            ),
            if (hasPhoto)
              ListTile(
                leading: Icon(Icons.delete_outline_rounded, color: AppColors.danger),
                title: Text('사진 지우기', style: TextStyle(color: AppColors.danger)),
                onTap: () {
                  Navigator.of(ctx).pop();
                  removePhoto();
                },
              ),
          ],
        ),
      ),
    );
  }

  // ---------------------------------------------------------------- 닉네임
  Map<String, dynamic> get nickStatus => asMap(me['nicknameChange']);
  bool get canChangeNick => nickStatus['canChange'] != false;

  String _dateText(Object? iso) {
    final t = iso == null ? null : DateTime.tryParse('$iso')?.toLocal();
    if (t == null) return '';
    return '${t.year}.${t.month}.${t.day}';
  }

  Future<void> saveNickname() async {
    final nick = nickCtrl.text.trim();
    if (nick == '${me['nickname'] ?? ''}') return;
    if (!_nickRe.hasMatch(nick)) {
      setState(() => nickError = '한글/영문/숫자/_ 2~12자로 정해 주세요.');
      return;
    }
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text("'$nick'(으)로 바꿀까요?"),
        content: const Text('닉네임은 30일에 한 번만 바꿀 수 있어요.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('취소')),
          FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('바꾸기')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() => busy = true);
    try {
      await Api.i.call('PUT', '/me/nickname', body: {'nickname': nick});
      await _refreshEverywhere();
      toast('닉네임을 바꿨어요.');
    } on ApiException catch (e) {
      if (mounted) setState(() => nickError = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  // ---------------------------------------------------------------- 이모티콘 (프리미엄)
  Future<void> setEmoji(String? emoji) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await Api.i.call('PUT', '/me/emoji', body: {'emoji': emoji});
      await _refreshEverywhere();
    } on ApiException catch (e) {
      toast(e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final nickname = '${me['nickname'] ?? ''}';
    final emoji = me['emoji'] as String?;
    final changed = nickCtrl.text.trim() != nickname;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom), // 키보드가 올라와도 가리지 않게
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.88),
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(Gap.page, 0, Gap.page, Gap.xl),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Text('프로필 편집', style: TextStyle(fontSize: AppType.title, fontWeight: FontWeight.w700)),
                const SizedBox(height: Gap.xl),

                // 사진
                Center(
                  child: InkWell(
                    customBorder: const CircleBorder(),
                    onTap: busy ? null : photoMenu,
                    child: Stack(
                      clipBehavior: Clip.none,
                      children: [
                        Avatar(name: nickname, size: 96, emoji: emoji, photoUrl: me['avatarUrl'] as String?),
                        Positioned(
                          left: -4,
                          bottom: -4,
                          child: Container(
                            padding: const EdgeInsets.all(6),
                            decoration: BoxDecoration(color: AppColors.accent, shape: BoxShape.circle, border: Border.all(color: AppColors.bg, width: 2)),
                            child: const Icon(Icons.photo_camera_rounded, size: 16, color: Colors.white),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 6),
                Center(
                  child: TextButton(onPressed: busy ? null : photoMenu, child: const Text('사진 바꾸기')),
                ),
                const SizedBox(height: Gap.lg),

                // 닉네임
                const SectionLabel('닉네임'),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: TextField(
                        controller: nickCtrl,
                        enabled: canChangeNick && !busy,
                        maxLength: 12,
                        decoration: InputDecoration(hintText: '한글/영문/숫자/_ 2~12자', errorText: nickError, counterText: ''),
                        onSubmitted: (_) => saveNickname(),
                      ),
                    ),
                    const SizedBox(width: Gap.sm),
                    FilledButton(
                      onPressed: canChangeNick && changed && !busy ? saveNickname : null,
                      child: const Text('저장'),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  canChangeNick
                      ? '닉네임은 30일에 한 번 바꿀 수 있어요.'
                      : '${_dateText(nickStatus['nextAvailableAt'])}부터 다시 바꿀 수 있어요. (30일에 한 번)',
                  style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft),
                ),
                const SizedBox(height: Gap.xl),

                // 이모티콘
                const SectionLabel('이름 옆 움짤 이모티콘'),
                if (isPremium) ...[
                  if (premiumInfo == null)
                    const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()))
                  else ...[
                    EmojiPicker(
                      categories: EmojiPicker.categoriesOf(premiumInfo!),
                      options: EmojiPicker.optionsOf(premiumInfo!),
                      current: emoji,
                      onPick: busy ? null : setEmoji,
                    ),
                    Align(
                      alignment: Alignment.centerLeft,
                      child: TextButton(onPressed: busy || emoji == null ? null : () => setEmoji(null), child: const Text('이모티콘 없애기')),
                    ),
                  ],
                ] else
                  RaisedCard(
                    onTap: () {
                      Navigator.of(context).pop();
                      Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => PremiumScreen(state: state)));
                    },
                    child: Row(
                      children: [
                        Icon(Icons.auto_awesome_rounded, color: AppColors.gold),
                        const SizedBox(width: Gap.md),
                        const Expanded(child: Text('프리미엄이 되면 이름 옆에 움직이는 이모티콘(52종)을 달 수 있어요.')),
                        Icon(Icons.chevron_right_rounded, color: AppColors.inkMute),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
