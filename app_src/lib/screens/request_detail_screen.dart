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
import '../widgets/edit_request_dialog.dart';
import '../widgets/feedback_card.dart';
import '../widgets/member_profile.dart';
import '../widgets/report_dialog.dart';
import '../widgets/request_widgets.dart';
import '../widgets/stat_widgets.dart';
import '../widgets/ui.dart';
import 'chat_screen.dart';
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
    // 다른 곳(수락 확인 팝업 등)에서 이 요청을 바꾼 경우에도 바로 반영. 이 화면 자신이 보낸 신호면 이미 load() 하므로 건너뛴다
    localSub = Realtime.i.localChanges.listen((id) {
      if (id == widget.requestId && mounted && !busy) load();
    });
  }

  StreamSubscription<int?>? localSub;

  @override
  void dispose() {
    localSub?.cancel();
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
      Realtime.i.requestChanged(widget.requestId); // 목록·홈 화면도 바로 갱신 (내 행동에는 서버 알림이 오지 않는다)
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

  /// 요청자: 도우미의 수락을 확인 → 채팅이 열린다
  Future<void> confirmHelper() async {
    var ok = false;
    await act(() async {
      await Api.i.call('POST', '/requests/${widget.requestId}/confirm');
      ok = true;
    }, done: '수락했어요. 이제 채팅으로 이야기할 수 있어요.');
    if (ok && mounted) openChat();
  }

  /// 요청자: 도우미를 거절 → 요청은 다시 대기 상태
  Future<void> rejectHelper() async {
    if (!await confirm('이 도우미를 거절할까요? 요청은 다시 다른 사람에게 열려요.', ok: '거절')) return;
    await act(() async {
      await Api.i.call('POST', '/requests/${widget.requestId}/reject');
    }, done: '거절했어요. 요청은 다시 다른 도우미를 기다려요.');
  }

  Future<void> openChat() async {
    final r = req;
    if (r == null) return;
    final peer = r['isMine'] == true ? asMap(r['helper']) : asMap(r['requester']);
    await Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (_) => ChatScreen(requestId: widget.requestId, requestTitle: '${r['title'] ?? ''}', peerName: '${peer['nickname'] ?? ''}'),
    ));
    if (mounted) await load(); // 읽음 표시가 바뀌었으니 새로 불러온다
  }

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
      Realtime.i.requestChanged(widget.requestId); // 차단한 사람의 요청은 목록에서 빠진다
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
    if (done == true) {
      toast('도움이 완료됐어요. 고맙습니다!');
      Realtime.i.requestChanged(widget.requestId);
    }
    await load();
  }

  Future<void> withdraw() async {
    if (!await confirm('도움을 포기할까요? 요청은 다시 다른 사람에게 열립니다.', ok: '포기')) return;
    await act(() async {
      await Api.i.call('POST', '/requests/${widget.requestId}/withdraw');
    }, done: '도움을 포기했어요.');
  }

  /// 요청자: 대기 중인 요청의 제목/설명 고치기
  Future<void> editRequest() async {
    final r = req;
    if (r == null) return;
    final res = await showEditRequestDialog(
      context,
      title: (r['title'] ?? '').toString(),
      description: (r['description'] ?? '').toString(),
    );
    if (res == null || !mounted) return;
    await act(() async {
      await Api.i.call('PATCH', '/requests/${widget.requestId}', body: <String, dynamic>{'title': res['title'], 'description': res['description']});
    }, done: '요청을 고쳤어요.');
  }

  static const Map<int, String> extendOptions = {30: '30분', 60: '1시간', 180: '3시간'};

  /// 요청자: 마감 시간 늘리기 (등록 후 최대 24시간까지)
  Future<void> extend() async {
    final minutes = await showDialog<int>(
      context: context,
      builder: (ctx) => SimpleDialog(
        title: const Text('마감 시간 늘리기'),
        children: [
          for (final e in extendOptions.entries)
            SimpleDialogOption(onPressed: () => Navigator.of(ctx).pop(e.key), child: Text('+${e.value}')),
        ],
      ),
    );
    if (minutes == null || !mounted) return;
    await act(() async {
      await Api.i.call('PATCH', '/requests/${widget.requestId}', body: <String, dynamic>{'extendMinutes': minutes});
    }, done: '마감 시간을 늘렸어요. (등록 후 최대 24시간까지)');
  }

  /// 요청자: 취소/마감된 요청을 같은 내용으로 새로 올리기
  Future<void> repost() async {
    if (busy) return;
    setState(() => busy = true);
    try {
      final res = await Api.i.call('POST', '/requests/${widget.requestId}/repost');
      final id = (asMap(res['request'])['id'] as num?)?.toInt();
      Realtime.i.requestChanged(id);
      toast('같은 내용으로 다시 올렸어요.');
      if (id != null && mounted) {
        await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => RequestDetailScreen(requestId: id)));
      }
    } on ApiException catch (e) {
      toast(apiMessage(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> cancel() async {
    if (!await confirm('이 요청을 취소할까요?', ok: '취소하기')) return;
    await act(() async {
      await Api.i.call('POST', '/requests/${widget.requestId}/cancel');
    }, done: '요청을 취소했어요.');
  }

  String chatLabel(Map<String, dynamic> r) {
    final n = (r['chatUnread'] as num?)?.toInt() ?? 0;
    return n > 0 ? '채팅 (안 읽음 $n)' : '채팅';
  }

  /// 지금 상태에서 할 수 있는 행동들. primary = 아래 큰 파란 버튼(하나), 나머지는 그 위 한 줄의 작은 버튼.
  List<_Act> actionList(Map<String, dynamic> r) {
    final status = (r['status'] ?? '').toString();
    final mine = r['isMine'] == true;
    final helping = r['isHelping'] == true;
    final out = <_Act>[];

    if (status == 'waiting') {
      if (!mine) out.add(_Act('도와주기 (수락)', accept, primary: true));
      if (mine) {
        out.add(_Act('내용 수정', editRequest));
        out.add(_Act('마감 연장', extend));
        out.add(_Act('요청 취소', cancel, danger: true));
      }
    } else if (status == 'accepted') {
      final confirmed = r['helperConfirmed'] == true;
      if (mine && !confirmed) {
        out.add(_Act('도우미 수락', confirmHelper, primary: true));
        out.add(_Act('거절', rejectHelper, danger: true));
      }
      if (confirmed) out.add(_Act(chatLabel(r), openChat, primary: !helping));
      if (helping) {
        if (confirmed) out.add(_Act('도움 시작', start, primary: true));
        out.add(_Act('포기', withdraw, danger: true));
      }
      if (mine) out.add(_Act('요청 취소', cancel, danger: true));
    } else if (status == 'in_progress') {
      out.add(_Act(chatLabel(r), openChat));
      if (helping) {
        out.add(_Act('QR 스캔으로 완료', scan, primary: true));
        out.add(_Act('코드 입력', typeCode));
        out.add(_Act('포기', withdraw, danger: true));
      }
      if (mine) {
        out.add(_Act('완료 QR 보여주기', showQr, primary: true));
        out.add(_Act('요청 취소', cancel, danger: true));
      }
    }
    if ((status == 'cancelled' || status == 'expired') && mine) out.add(_Act('같은 내용으로 다시 올리기', repost, primary: true));
    // 끝난 요청의 대화는 읽기 전용으로 볼 수 있다 (도우미가 정해졌고 확인된 경우)
    if ((status == 'completed' || status == 'cancelled') && r['helperConfirmed'] == true && (mine || helping)) {
      out.add(_Act(r['chatUnread'] is num && (r['chatUnread'] as num) > 0 ? chatLabel(r) : '채팅 보기', openChat));
    }
    // primary 는 하나만 (먼저 나온 것)
    var seen = false;
    return [
      for (final a in out)
        if (a.primary && seen) _Act(a.label, a.onTap, danger: a.danger) else (() { if (a.primary) seen = true; return a; })(),
    ];
  }

  /// 화면 아래 고정 버튼 영역: 위에 보조 버튼 한 줄, 아래 큰 기본 버튼
  Widget? actionBar(Map<String, dynamic> r) {
    final acts = actionList(r);
    if (acts.isEmpty) return null;
    final primary = acts.where((a) => a.primary).toList();
    final rest = acts.where((a) => !a.primary).toList();
    return SafeArea(
      top: false,
      child: Container(
        padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.md, Gap.lg, Gap.md),
        decoration: BoxDecoration(color: AppColors.card, border: Border(top: BorderSide(color: AppColors.line))),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (rest.isNotEmpty)
              Row(
                children: [
                  for (var i = 0; i < rest.length; i++) ...[
                    if (i > 0) const SizedBox(width: Gap.sm),
                    Expanded(
                      child: OutlinedButton(
                        onPressed: busy ? null : rest[i].onTap,
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size.fromHeight(46),
                          padding: const EdgeInsets.symmetric(horizontal: 8),
                          foregroundColor: rest[i].danger ? AppColors.danger : AppColors.ink,
                          textStyle: const TextStyle(fontFamily: AppType.family, fontSize: AppType.sub, fontWeight: FontWeight.w600),
                        ),
                        child: Text(rest[i].label, maxLines: 1, overflow: TextOverflow.ellipsis),
                      ),
                    ),
                  ],
                ],
              ),
            if (rest.isNotEmpty && primary.isNotEmpty) const SizedBox(height: Gap.sm),
            if (primary.isNotEmpty)
              SizedBox(
                width: double.infinity,
                child: FilledButton(
                  onPressed: busy ? null : primary.first.onTap,
                  style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(54)),
                  child: Text(primary.first.label),
                ),
              ),
          ],
        ),
      ),
    );
  }

  static const TextStyle valueStyle = TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w500);

  /// 정보 한 줄: 왼쪽 항목 이름(회색), 오른쪽 값
  /// profileOf: 주면 이 줄을 눌러 그 사람의 간략 프로필(성공률·배지)을 볼 수 있다
  Widget infoRow(String label, String value, {List<InlineSpan>? spans, Color? color, String? profileOf}) {
    final style = color == null ? valueStyle : valueStyle.copyWith(color: color, fontWeight: FontWeight.w600);
    final row = Padding(
      padding: const EdgeInsets.symmetric(vertical: 7),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(width: 88, child: Text(label, style: TextStyle(fontSize: AppType.body, color: AppColors.inkSoft))),
          Expanded(
            child: spans == null
                ? Text(value, textAlign: TextAlign.right, style: style)
                : Text.rich(TextSpan(children: spans), textAlign: TextAlign.right, style: style),
          ),
          if (profileOf != null) Icon(Icons.chevron_right_rounded, size: 20, color: AppColors.inkMute),
        ],
      ),
    );
    return profileOf == null ? row : MemberTap(nickname: profileOf, child: row);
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
      bottomNavigationBar: req == null ? null : actionBar(req!),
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
              padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.sm, Gap.lg, Gap.xxxl),
              children: [
                RaisedCard(
                  padding: const EdgeInsets.all(Gap.xxl),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Pill('${cat['name'] ?? ''}', color: AppColors.inkSoft, background: AppColors.card2),
                          const SizedBox(width: 6),
                          StatusChip(status: status),
                        ],
                      ),
                      const SizedBox(height: Gap.lg),
                      Text('${r['title'] ?? ''}', style: Theme.of(context).textTheme.headlineSmall),
                      if (desc.isNotEmpty) ...[
                        const SizedBox(height: Gap.md),
                        Text(desc, style: TextStyle(fontSize: AppType.body, height: 1.6, color: AppColors.ink.withValues(alpha: 0.85))),
                      ],
                      const SizedBox(height: Gap.xl),
                      Text('+${r['rewardPoints'] ?? 0}P',
                          style: TextStyle(fontSize: AppType.h1, fontWeight: FontWeight.w700, color: AppColors.gold, letterSpacing: -0.4)),
                    ],
                  ),
                ),
                RaisedCard(
                  padding: const EdgeInsets.symmetric(horizontal: Gap.xl, vertical: Gap.md),
                    child: Column(
                      children: [
                        infoRow('요청자', '', spans: nameSpans(rq), profileOf: '${rq['nickname'] ?? ''}'),
                        if (helper != null) infoRow('도우미', '', spans: nameSpans(helper), profileOf: '${helper['nickname'] ?? ''}'),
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
                if (r['isMine'] == true && helper != null && (status == 'accepted' || status == 'in_progress' || status == 'completed'))
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: HelperStatsInline(requestId: widget.requestId),
                  ),
                if (status == 'completed' && (r['isMine'] == true || r['isHelping'] == true))
                  FeedbackCard(key: ValueKey<String>('feedback-${widget.requestId}'), requestId: widget.requestId),
                if (status == 'waiting' && r['isMine'] != true)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(4, Gap.xs, 4, Gap.lg),
                    child: Text(
                      '수락하면 현재 위치가 서버로 전송되어 거리를 계산하고, 그 거리에 따라 완료할 수 있는 최소 시간이 정해져요.',
                      style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft, height: 1.5),
                    ),
                  ),
                if (status == 'accepted' && r['helperConfirmed'] == false)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(4, Gap.xs, 4, Gap.lg),
                    child: Text(
                      r['isMine'] == true
                          ? '도우미가 수락했어요. 수락하면 1:1 채팅이 열려요.'
                          : '요청자가 수락을 확인하면 채팅이 열리고 도움을 시작할 수 있어요.',
                      style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft, height: 1.5),
                    ),
                  ),

              ],
            ),
          );
        }),
      ),
    );
  }
}

/// 요청 상세의 행동 하나
class _Act {
  const _Act(this.label, this.onTap, {this.primary = false, this.danger = false});

  final String label;
  final VoidCallback onTap;
  final bool primary; // 아래 큰 파란 버튼
  final bool danger; // 취소/포기처럼 되돌리기 어려운 행동 (빨간 글씨)
}
