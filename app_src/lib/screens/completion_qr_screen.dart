import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:qr_flutter/qr_flutter.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/location.dart';
import '../theme.dart';

/// 요청자 화면: 도우미에게 보여줄 일회용 완료 QR.
/// 토큰은 짧은 시간만 유효하고 한 번만 쓸 수 있다. 도우미가 완료하면 자동으로 닫힌다.
class CompletionQrScreen extends StatefulWidget {
  const CompletionQrScreen({super.key, required this.requestId});

  final int requestId;

  @override
  State<CompletionQrScreen> createState() => _CompletionQrScreenState();
}

class _CompletionQrScreenState extends State<CompletionQrScreen> {
  String? token;
  DateTime? expiresAt;
  String? error;
  bool busy = false;
  int remaining = 0;
  Timer? ticker;
  Timer? poller;

  @override
  void initState() {
    super.initState();
    ticker = Timer.periodic(const Duration(seconds: 1), (_) => tick());
    poller = Timer.periodic(const Duration(seconds: 3), (_) => checkDone());
    generate();
  }

  @override
  void dispose() {
    ticker?.cancel();
    poller?.cancel();
    super.dispose();
  }

  void tick() {
    final e = expiresAt;
    if (e == null || !mounted) return;
    final r = e.difference(DateTime.now()).inSeconds;
    setState(() => remaining = r < 0 ? 0 : r);
  }

  Future<void> generate() async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final loc = await LocationService.current();
      final res = await Api.i.call('POST', '/requests/${widget.requestId}/qr', body: {'lat': loc.lat, 'lng': loc.lng});
      final qr = asMap(res['qr']);
      final exp = DateTime.tryParse('${qr['expiresAt']}');
      if (!mounted) return;
      setState(() {
        token = qr['token']?.toString();
        expiresAt = exp;
        remaining = exp == null ? 0 : (exp.difference(DateTime.now()).inSeconds).clamp(0, 100000).toInt();
      });
    } on LocationException catch (e) {
      if (mounted) setState(() => error = e.message);
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  bool checking = false;

  /// 도우미가 완료했는지 확인 (완료되면 이 화면을 닫고 true 를 돌려준다)
  Future<void> checkDone() async {
    if (checking || !mounted) return;
    checking = true;
    try {
      final res = await Api.i.call('GET', '/requests/${widget.requestId}');
      final status = asMap(res['request'])['status'];
      if (status == 'completed' && mounted) {
        poller?.cancel();
        Navigator.of(context).pop(true);
      }
    } on ApiException {
      // 일시적인 오류는 다음 주기에 다시 확인
    } finally {
      checking = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = token;
    final expired = t != null && remaining <= 0;
    return Scaffold(
      appBar: AppBar(title: const Text('완료 QR')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            Text(
              '도움을 받았다면 도우미에게 이 QR 을 보여주세요.\n카메라가 안 되면 아래 숫자 6자리를 불러 주세요.',
              textAlign: TextAlign.center,
              style: TextStyle(height: 1.5, color: AppColors.inkSoft),
            ),
            const SizedBox(height: 20),
            if (error != null) ...[
              Text(error!, textAlign: TextAlign.center, style: TextStyle(color: Theme.of(context).colorScheme.error)),
              const SizedBox(height: 12),
            ],
            if (t == null && busy) const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator())),
            if (t != null)
              Center(
                child: Opacity(
                  opacity: expired ? 0.2 : 1,
                  child: Container(
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(24),
                      border: Border.all(color: AppColors.line, width: 2),
                    ),
                    padding: const EdgeInsets.all(18),
                    child: QrImageView(data: t, size: 240),
                  ),
                ),
              ),
            if (t != null) ...[
              const SizedBox(height: 12),
              Text(
                expired ? '만료되었어요. 새로 만들어 주세요.' : '$remaining초 안에 스캔해 주세요',
                textAlign: TextAlign.center,
                style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16, color: expired ? AppColors.danger : AppColors.accent),
              ),
              const SizedBox(height: 16),
              // 손으로 칠 수 있는 완료 코드 (숫자 6자리, 읽기 쉽게 3자리씩 띄움). 누르면 복사.
              Center(
                child: Opacity(
                  opacity: expired ? 0.3 : 1,
                  child: InkWell(
                    borderRadius: BorderRadius.circular(16),
                    onTap: expired
                        ? null
                        : () async {
                            await Clipboard.setData(ClipboardData(text: t));
                            if (!context.mounted) return;
                            ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('코드를 복사했어요.')));
                          },
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 12),
                      decoration: BoxDecoration(color: AppColors.card2, borderRadius: BorderRadius.circular(16)),
                      child: Column(
                        children: [
                          Text('완료 코드', style: TextStyle(fontSize: 12, color: AppColors.inkSoft, fontWeight: FontWeight.w600)),
                          const SizedBox(height: 4),
                          Text(
                            t.length == 6 ? '${t.substring(0, 3)} ${t.substring(3)}' : t,
                            style: const TextStyle(fontSize: 34, fontWeight: FontWeight.w800, letterSpacing: 4, fontFeatures: [FontFeature.tabularFigures()]),
                          ),
                          const SizedBox(height: 2),
                          Text('누르면 복사', style: TextStyle(fontSize: 11, color: AppColors.inkMute)),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ],
            const SizedBox(height: 8),
            FilledButton(
              onPressed: busy ? null : generate,
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Text(t == null ? '다시 시도' : '새 QR 만들기'),
              ),
            ),
            const SizedBox(height: 8),
            Text(
              '새 QR 을 만들면 이전 QR 은 바로 못 쓰게 돼요.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12, color: AppColors.inkSoft),
            ),
          ],
        ),
      ),
    );
  }
}
