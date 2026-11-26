import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/location.dart';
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

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.card,
      appBar: AppBar(backgroundColor: AppColors.card, title: const Text('도움 요청하기')),
      body: SafeArea(
        child: Form(
          key: formKey,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              DropdownButtonFormField<String>(
                initialValue: category,
                decoration: const InputDecoration(labelText: '카테고리'),
                items: [
                  for (final c in widget.categories)
                    DropdownMenuItem<String>(value: c['code'] as String, child: Text('${c['name']}')),
                ],
                onChanged: (v) => setState(() => category = v),
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: title,
                maxLength: 100,
                decoration: const InputDecoration(labelText: '제목'),
                validator: (v) => (v == null || v.trim().length < 2) ? '2자 이상 입력해 주세요.' : null,
              ),
              const SizedBox(height: 4),
              TextFormField(
                controller: description,
                maxLength: 1000,
                maxLines: 4,
                decoration: const InputDecoration(labelText: '설명 (선택)', alignLabelWithHint: true),
              ),
              const SizedBox(height: 8),
              DropdownButtonFormField<int>(
                initialValue: expiresInMinutes,
                decoration: const InputDecoration(labelText: '모집 시간'),
                items: [
                  for (final e in expiryOptions.entries) DropdownMenuItem<int>(value: e.key, child: Text(e.value)),
                ],
                onChanged: (v) => setState(() => expiresInMinutes = v ?? 120),
              ),
              if (favoriteCount > 0)
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  value: callFavorites,
                  onChanged: (v) => setState(() => callFavorites = v),
                  title: const Text('단골 도우미에게 먼저 알리기', style: TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: Text('단골 $favoriteCount명에게 "단골 요청" 알림이 가요. 다른 이웃에게는 평소처럼 알려요.'),
                ),
              const SizedBox(height: 12),
              Text(
                '현재 위치로 등록됩니다. 정확한 위치는 도우미가 수락한 뒤에만 공개되고, 그 전에는 대략적인 거리만 보여요.',
                style: TextStyle(fontSize: 12, color: AppColors.inkSoft),
              ),
              if (error != null) ...[
                const SizedBox(height: 12),
                Text(error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
              ],
              const SizedBox(height: 16),
              FilledButton(
                onPressed: busy ? null : submit,
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Text(busy ? '등록 중…' : '등록하기'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
