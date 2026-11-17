import 'dart:async';

import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';

/// 광고 시청 화면 (모의). 실제 광고 SDK(AdMob 등)를 붙일 때 이 화면의 "재생" 부분만 SDK 의 보상형 광고로 바꾸면 된다.
/// 흐름: 서버에서 광고 세션 시작 → (광고 재생, 최소 시청 시간) → 서버에 시청 완료 보고 → 결과(Map)를 돌려준다.
/// 결과: {id, placement, bonusPoints, balance}. 중간에 닫으면 null.
class MockAdScreen extends StatefulWidget {
  const MockAdScreen({super.key, required this.placement});

  /// 'reward_bonus' (보너스 포인트) 또는 'exchange_gate' (환전 전 시청)
  final String placement;

  @override
  State<MockAdScreen> createState() => _MockAdScreenState();
}

class _MockAdScreenState extends State<MockAdScreen> {
  String? sessionId;
  int total = 5;
  int remaining = 5;
  String? error;
  bool starting = true;
  bool completing = false;
  Timer? timer;

  @override
  void initState() {
    super.initState();
    start();
  }

  @override
  void dispose() {
    timer?.cancel();
    super.dispose();
  }

  Future<void> start() async {
    setState(() {
      starting = true;
      error = null;
    });
    try {
      final res = await Api.i.call('POST', '/ads/start', body: {'placement': widget.placement});
      final ad = asMap(res['ad']);
      final secs = (ad['minWatchSeconds'] as num?)?.toInt() ?? 5;
      if (!mounted) return;
      setState(() {
        sessionId = ad['sessionId']?.toString();
        total = secs;
        remaining = secs;
        starting = false;
      });
      timer?.cancel();
      timer = Timer.periodic(const Duration(seconds: 1), (t) {
        if (!mounted) return;
        if (remaining <= 1) {
          t.cancel();
          setState(() => remaining = 0);
        } else {
          setState(() => remaining -= 1);
        }
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        error = e.message;
        starting = false;
      });
    }
  }

  Future<void> complete() async {
    final id = sessionId;
    if (id == null || completing) return;
    setState(() {
      completing = true;
      error = null;
    });
    try {
      final res = await Api.i.call('POST', '/ads/complete', body: {'sessionId': id});
      if (!mounted) return;
      Navigator.of(context).pop(asMap(res['ad']));
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        completing = false;
        error = e.message;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final done = sessionId != null && remaining == 0;
    final bonus = widget.placement == 'reward_bonus';
    return Scaffold(
      appBar: AppBar(title: const Text('광고')),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            children: [
              Expanded(
                child: Container(
                  width: double.infinity,
                  decoration: BoxDecoration(
                    color: AppColors.coralSoft,
                    borderRadius: BorderRadius.circular(24),
                  ),
                  child: Center(
                    child: starting
                        ? const CircularProgressIndicator()
                        : Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Icon(Icons.smart_display_outlined, size: 56, color: AppColors.coral),
                              const SizedBox(height: 12),
                              const Text('모의 광고', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 18)),
                              const SizedBox(height: 4),
                              const Text('실제 광고 SDK 로 교체될 자리예요', style: TextStyle(fontSize: 12, color: AppColors.inkSoft)),
                              const SizedBox(height: 20),
                              if (sessionId != null)
                                SizedBox(
                                  width: 160,
                                  child: ClipRRect(
                                    borderRadius: BorderRadius.circular(999),
                                    child: LinearProgressIndicator(
                                      value: total == 0 ? 1 : (total - remaining) / total,
                                      minHeight: 8,
                                      backgroundColor: Colors.white,
                                    ),
                                  ),
                                ),
                              const SizedBox(height: 8),
                              if (sessionId != null) Text(done ? '시청 완료!' : '$remaining초 남았어요'),
                            ],
                          ),
                  ),
                ),
              ),
              if (error != null) ...[
                const SizedBox(height: 12),
                Text(error!, textAlign: TextAlign.center, style: TextStyle(color: Theme.of(context).colorScheme.error)),
              ],
              const SizedBox(height: 16),
              SizedBox(
                width: double.infinity,
                child: FilledButton(
                  onPressed: sessionId == null
                      ? (starting ? null : start)
                      : (done && !completing ? complete : null),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    child: Text(sessionId == null
                        ? '다시 시도'
                        : completing
                            ? '확인 중…'
                            : done
                                ? (bonus ? '보너스 받기' : '계속하기')
                                : '광고 시청 중…'),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
