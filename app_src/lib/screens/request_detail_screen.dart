import 'dart:async';

import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/location.dart';
import '../services/nav.dart';
import '../services/realtime.dart';
import '../theme.dart';
import '../widgets/animated_emoji.dart';
import '../widgets/code_input_dialog.dart';
import '../widgets/report_dialog.dart';
import '../widgets/request_widgets.dart';
import '../widgets/ui.dart';
import 'completion_qr_screen.dart';
import 'scan_screen.dart';

/// 요청 상세 + 상태에 따른 동작(수락/시작/포기/취소).
/// 진행 중에는 요청자가 완료 QR 을 보여주고, 도우미가 스캔(또는 코드 입력)해서 완료한다.
class RequestDetailScreen extends StatefulWidget {
  const RequestDetailScreen({super.key, required this.requestId});

  final int requestId;

  @override
  State<RequestDetailScreen> createState() => _RequestDetailScreenState();
}

class _RequestDetailScreenState extends State<RequestDetailScreen> {
  Map<String, dynamic>? req;
  String? error;
  bool loading = true;
  bool busy = false;
  StreamSubscription<Map<String, dynamic>>? sub;

  @override
  void initState() {
    super.initState();
    load();
    // 이 요청에 대한 알림(수락/시작/완료/취소 등)이 오면 바로 새로 불러온다
    sub = Realtime.i.events.listen((n) {
      if ((n['requestId'] as num?)?.toInt() == widget.requestId && mounted) load();
    });
  }

  @override
  void dispose() {
    sub?.cancel();
    super.dispose();
  }

  Future<void> load() async {
    setState(() {
      loading = req == null;
      error = null;
    });
    try {
      final res = await Api.i.call('GET', '/requests/${widget.requestId}');
      if (!mounted) return;
      setState(() {
        req = asMap(res['request']);
        loading = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        error = e.message;
        loading = false;
      });
    }
  }

  void toast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  /// 서버 호출을 감싸 중복 탭을 막고, 오류는 안내 문구로 보여준다.
  Future<void> act(Future<void> Function() run, {String? done}) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await run();
      if (done != null) toast(done);
    } on LocationException catch (e) {
      toast(e.message);
    } on ApiException catch (e) {
      toast(apiMessage(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
    await load();
  }

  String apiMessage(ApiException e) {
    if (e.code == 'TOO_EARLY') {
      final sec = (e.extra['remainingSec'] as num?)?.toInt();
      if (sec != null && sec > 0) {
        final m = sec ~/ 60;
        final s = sec % 60;
        return '아직 완료할 수 없어요. ${m > 0 ? '$m분 ' : ''}$s초 뒤에 다시 시도해 주세요.';
      }
    }
    return e.message;
  }

  Future<bool> confirm(String message, {String ok = '확인'}) async {
    final r = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        content: Text(message),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('아니오')),
          FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: Text(ok)),
        ],
      ),
    );
    return r == true;
  }

  Future<void> accept() => act(() async {
        final loc = await LocationService.current();
        await Api.i.call('POST', '/requests/${widget.requestId}/accept', body: {'lat': loc.lat, 'lng': loc.lng});
      }, done: '수락했어요. 요청자에게 알림이 갑니다.');

  Future<void> start() => act(() async {
        await Api.i.call('POST', '/requests/${widget.requestId}/start');
      }, done: '도움을 시작했어요.');

  /// 도우미: 요청자의 QR 에서 읽은(또는 입력한) 코드로 완료 처리
  Future<void> submitToken(String token) => act(() async {
        final loc = await LocationService.current();
        await Api.i.call('POST', '/requests/${widget.requestId}/complete',
            body: {'token': token.trim(), 'lat': loc.lat, 'lng': loc.lng, 'method': 'qr'});
      }, done: '완료됐어요! 보상 포인트가 지급됩니다.');

  Future<void> scan() async {
    final code = await Navigator.of(context).push<String>(MaterialPageRoute<String>(builder: (_) => const ScanScreen()));
    if (code == null || !mounted) return;
    await submitToken(code);
  }

  Future<void> typeCode() async {
    final code = await showCodeInputDialog(context);
    if (code == null || code.isEmpty || !mounted) return;
    await submitToken(code);
  }

  /// 신고 (이 요청의 상대방). 신고는 상대방에게 알려지지 않는다.
  Future<void> report() async {
    final r = await showReportDialog(context);
    if (r == null || !mounted) return;
    await act(() async {
      final body = <String, dynamic>{
        'requestId': widget.requestId,
        'reason': r['reason'],
        'alsoBlock': r['alsoBlock'] == true,
      };
      final d = '${r['detail'] ?? ''}';
      if (d.isNotEmpty) body['detail'] = d;
      final res = await Api.i.call('POST', '/reports', body: body);
      var msg = '신고가 접수됐어요.';
      if (r['alsoBlock'] == true) {
        msg += res['blocked'] == true ? ' 상대방을 차단했어요.' : ' (지금은 차단할 수 없어요. 진행 중인 도움이 끝난 뒤 다시 시도해 주세요.)';
      }
      toast(msg);
    });
  }

  /// 차단 (이 요청의 상대방). 서로의 요청이 보이지 않게 된다.
  Future<void> block() async {
    if (!await confirm('이 사람을 차단할까요? 서로의 요청이 보이지 않게 돼요. (차단 관리에서 해제할 수 있어요)', ok: '차단')) return;
    if (busy) return;
    setState(() => busy = true);
    try {
      final res = await Api.i.call('POST', '/blocks', body: {'requestId': widget.requestId});
      messengerKey.currentState?.showSnackBar(SnackBar(content: Text(res['created'] == false ? '이미 차단한 사람이에요.' : '차단했어요.')));
      if (mounted) Navigator.of(context).pop();
      return;
    } on ApiException catch (e) {
      toast(apiMessage(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  /// 요청자: 완료 QR 보여주기
  Future<void> showQr() async {
    final done = await Navigator.of(context).push<bool>(
      MaterialPageRoute<bool>(builder: (_) => CompletionQrScreen(requestId: widget.requestId)),
    );
    if (done == true) toast('도움이 완료됐어요. 고맙습니다!');
    await load();
  }

  Future<void> withdraw() async {
    if (!await confirm('도움을 포기할까요? 요청은 다시 다른 사람에게 열립니다.', ok: '포기')) return;
    await act(() async {
      await Api.i.call('POST', '/requests/${widget.requestId}/withdraw');
    }, done: '도움을 포기했어요.');
  }

  Future<void> cancel() async {
    if (!await confirm('이 요청을 취소할까요?', ok: '취소하기')) return;
    await act(() async {
      await Api.i.call('POST', '/requests/${widget.requestId}/cancel');
    }, done: '요청을 취소했어요.');
  }

  List<Widget> actions(Map<String, dynamic> r) {
    final status = (r['status'] ?? '').toString();
    final mine = r['isMine'] == true;
    final helping = r['isHelping'] == true;
    final out = <Widget>[];

    FilledButton primary(String label, VoidCallback f) => FilledButton(
          onPressed: busy ? null : f,
          child: Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Text(label)),
        );
    OutlinedButton secondary(String label, VoidCallback f) => OutlinedButton(
          onPressed: busy ? null : f,
          child: Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Text(label)),
        );

    if (status == 'waiting') {
      if (!mine) out.add(primary('도와주기 (수락)', accept));
      if (mine) out.add(secondary('요청 취소', cancel));
    } else if (status == 'accepted') {
      if (helping) {
        out.add(primary('도움 시작', start));
        out.add(secondary('포기', withdraw));
      }
      if (mine) out.add(secondary('요청 취소', cancel));
    } else if (status == 'in_progress') {
      if (helping) {
        out.add(primary('완료하기 (QR 스캔)', scan));
        out.add(secondary('코드 직접 입력', typeCode));
        out.add(secondary('포기', withdraw));
      }
      if (mine) {
        out.add(primary('완료 QR 보여주기', showQr));
        out.add(secondary('요청 취소', cancel));
      }
    }
    return [
      for (final w in out) Padding(padding: const EdgeInsets.only(bottom: 8), child: w),
    ];
  }

  static const TextStyle valueStyle = TextStyle(fontSize: 13, fontWeight: FontWeight.w600);

  Widget infoRow(String label, String value, {List<InlineSpan>? spans}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(width: 84, child: Text(label, style: const TextStyle(fontSize: 13, color: AppColors.inkSoft))),
          Expanded(
            child: spans == null
                ? Text(value, style: valueStyle)
                : Text.rich(TextSpan(children: spans), style: valueStyle),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final r = req;
    return Scaffold(
      appBar: AppBar(
        title: const Text('요청 상세'),
        actions: [
          if (r != null && ((r['isMine'] == true && r['helper'] is Map) || r['isHelping'] == true))
            PopupMenuButton<String>(
              tooltip: '더보기',
              onSelected: (v) => v == 'report' ? report() : block(),
              itemBuilder: (_) => const [
                PopupMenuItem<String>(value: 'report', child: Text('신고하기')),
                PopupMenuItem<String>(value: 'block', child: Text('차단하기')),
              ],
            ),
        ],
      ),
      body: SafeArea(
        child: Builder(builder: (context) {
          if (loading && r == null) return const Center(child: CircularProgressIndicator());
          if (r == null) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(error ?? '요청을 불러오지 못했어요.', textAlign: TextAlign.center),
                    const SizedBox(height: 12),
                    FilledButton(onPressed: load, child: const Text('다시 시도')),
                  ],
                ),
              ),
            );
          }
          final cat = asMap(r['category']);
          final rq = asMap(r['requester']);
          final helper = r['helper'] is Map ? asMap(r['helper']) : null;
          final status = (r['status'] ?? '').toString();
          final dist = distanceText(r['distanceM']);
          final desc = (r['description'] ?? '').toString();

          return RefreshIndicator(
            onRefresh: load,
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(16),
              children: [
                Row(
                  children: [
                    Pill('${cat['name'] ?? ''}'),
                    const Spacer(),
                    StatusChip(status: status),
                  ],
                ),
                const SizedBox(height: 12),
                Text('${r['title'] ?? ''}', style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w900)),
                if (desc.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  Text(desc, style: const TextStyle(height: 1.5)),
                ],
                const SizedBox(height: 16),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      children: [
                        infoRow('보상', '+${r['rewardPoints'] ?? 0}P'),
                        infoRow('요청자', '', spans: nameSpans(rq)),
                        if (helper != null) infoRow('도우미', '', spans: nameSpans(helper)),
                        if (dist.isNotEmpty) infoRow('거리', dist),
                        infoRow('등록', clockText(r['createdAt']?.toString())),
                        if (status == 'waiting') infoRow('마감', '${clockText(r['expiresAt']?.toString())} (${remainingText(r['expiresAt']?.toString())})'),
                        if (r['acceptedAt'] != null) infoRow('수락', clockText(r['acceptedAt']?.toString())),
                        if (r['minCompleteAt'] != null && (status == 'accepted' || status == 'in_progress'))
                          infoRow('완료 가능', '${clockText(r['minCompleteAt']?.toString())} 이후'),
                        if (r['completedAt'] != null) infoRow('완료', clockText(r['completedAt']?.toString())),
                      ],
                    ),
                  ),
                ),
                if (status == 'waiting' && r['isMine'] != true)
                  const Padding(
                    padding: EdgeInsets.only(bottom: 12),
                    child: Text(
                      '수락하면 현재 위치가 서버로 전송되어 거리를 계산하고, 그 거리에 따라 완료할 수 있는 최소 시간이 정해져요.',
                      style: TextStyle(fontSize: 12, color: AppColors.inkSoft),
                    ),
                  ),
                ...actions(r),
              ],
            ),
          );
        }),
      ),
    );
  }
}
