import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/location.dart';
import '../services/realtime.dart';
import '../theme.dart';

/// 도움 요청 등록. 현재 위치로 등록되며, 정확한 위치는 도우미가 수락한 뒤에만 상대에게 보인다.
class CreateRequestScreen extends StatefulWidget {
  const CreateRequestScreen({super.key, required this.categories});

  final List<Map<String, dynamic>> categories;

  @override
  State<CreateRequestScreen> createState() => _CreateRequestScreenState();
}

class _CreateRequestScreenState extends State<CreateRequestScreen> {
  final formKey = GlobalKey<FormState>();
  final title = TextEditingController();
  final description = TextEditingController();
  String? category;
  int expiresInMinutes = 120;
  bool busy = false;
  String? error;
  int favoriteCount = 0; // 단골 도우미 수 (있을 때만 "단골에게 먼저 알리기"를 보여 준다)
  bool callFavorites = false;

  static const Map<int, String> expiryOptions = {
    30: '30분',
    60: '1시간',
    120: '2시간',
    360: '6시간',
    1440: '24시간',
  };

  @override
  void initState() {
    super.initState();
    if (widget.categories.isNotEmpty) category = widget.categories.first['code'] as String?;
    loadFavorites();
  }

  Future<void> loadFavorites() async {
    try {
      final res = await Api.i.call('GET', '/favorites');
      final raw = res['items'];
      final n = raw is List ? raw.map((e) => asMap(e)).where((f) => f['active'] == true).length : 0;
      if (mounted) setState(() => favoriteCount = n);
    } on ApiException {
      // 단골 목록을 못 불러와도 요청 등록에는 영향이 없다
    }
  }

  @override
  void dispose() {
    title.dispose();
    description.dispose();
    super.dispose();
  }

  Future<void> submit() async {
    if (!formKey.currentState!.validate()) return;
    if (category == null) {
      setState(() => error = '카테고리를 선택해 주세요.');
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final loc = await LocationService.current();
      final body = <String, dynamic>{
        'category': category,
        'title': title.text.trim(),
        'lat': loc.lat,
        'lng': loc.lng,
        'expiresInMinutes': expiresInMinutes,
        if (callFavorites && favoriteCount > 0) 'callFavorites': true,
      };
      final d = description.text.trim();
      if (d.isNotEmpty) body['description'] = d;
      await Api.i.call('POST', '/requests', body: body);
      Realtime.i.requestChanged(); // 홈 현황판·내 활동 목록에 바로 반영
      if (!mounted) return;
      Navigator.of(context).pop(true);
    } on LocationException catch (e) {
      if (!mounted) return;
      setState(() => error = e.message);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Widget _label(String t) => Padding(
        padding: const EdgeInsets.only(bottom: Gap.sm),
        child: Text(t, style: TextStyle(fontSize: AppType.sub, fontWeight: FontWeight.w600, color: AppColors.ink)),
      );

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.card,
      appBar: AppBar(backgroundColor: AppColors.card, title: const Text('도움 요청하기')),
      body: SafeArea(
        child: Form(
          key: formKey,
          child: ListView(
            padding: const EdgeInsets.fromLTRB(Gap.xl, Gap.sm, Gap.xl, Gap.xxl),
            children: [
              // 카테고리: 한 번에 눌러 고르기
              _label('어떤 도움이 필요하세요?'),
              Wrap(
                spacing: Gap.sm,
                runSpacing: Gap.sm,
                children: [
                  for (final c in widget.categories)
                    ChoiceChip(
                      label: Text('${c['name']}'),
                      selected: category == c['code'],
                      onSelected: (_) => setState(() => category = c['code'] as String?),
                    ),
                ],
              ),
              const SizedBox(height: Gap.xxl),
              _label('제목'),
              TextFormField(
                controller: title,
                maxLength: 100,
                decoration: const InputDecoration(hintText: '예: C타입 충전기 30분만 빌려주세요'),
                validator: (v) => (v == null || v.trim().length < 2) ? '2자 이상 입력해 주세요.' : null,
              ),
              const SizedBox(height: Gap.sm),
              _label('설명 (선택)'),
              TextFormField(
                controller: description,
                maxLength: 1000,
                maxLines: 4,
                decoration: const InputDecoration(hintText: '시간, 장소, 필요한 것을 적어 주면 더 빨리 도움을 받아요'),
              ),
              const SizedBox(height: Gap.lg),
              _label('모집 시간'),
              Wrap(
                spacing: Gap.sm,
                runSpacing: Gap.sm,
                children: [
                  for (final e in expiryOptions.entries)
                    ChoiceChip(
                      label: Text(e.value),
                      selected: expiresInMinutes == e.key,
                      onSelected: (_) => setState(() => expiresInMinutes = e.key),
                    ),
                ],
              ),
              if (favoriteCount > 0) ...[
                const SizedBox(height: Gap.lg),
                Container(
                  decoration: BoxDecoration(color: AppColors.card2, borderRadius: BorderRadius.circular(kControlRadius)),
                  child: SwitchListTile(
                    value: callFavorites,
                    onChanged: (v) => setState(() => callFavorites = v),
                    title: const Text('단골 도우미에게 먼저 알리기'),
                    subtitle: Text('단골 $favoriteCount명에게 "단골 요청" 알림이 가요. 다른 멤버에게는 평소처럼 알려요.'),
                  ),
                ),
              ],
              const SizedBox(height: Gap.xl),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(Icons.location_on_outlined, size: 16, color: AppColors.inkSoft),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      '현재 위치로 등록돼요. 정확한 위치는 도우미가 수락한 뒤에만 공개되고, 그 전에는 대략적인 거리만 보여요.',
                      style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft, height: 1.5),
                    ),
                  ),
                ],
              ),
              if (error != null) ...[
                const SizedBox(height: Gap.md),
                Text(error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
              ],
            ],
          ),
        ),
      ),
      // 등록 버튼은 항상 화면 아래에
      bottomNavigationBar: SafeArea(
        top: false,
        child: Container(
          padding: const EdgeInsets.fromLTRB(Gap.xl, Gap.md, Gap.xl, Gap.md),
          decoration: BoxDecoration(color: AppColors.card, border: Border(top: BorderSide(color: AppColors.line))),
          child: FilledButton(
            onPressed: busy || category == null ? null : submit,
            child: Text(busy ? '등록 중…' : (category == null ? '카테고리를 골라 주세요' : '등록하기')),
          ),
        ),
      ),
    );
  }
}
