import 'dart:async';

import 'package:flutter/material.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../services/realtime.dart';
import '../theme.dart';
import '../widgets/animated_emoji.dart';
import '../widgets/member_profile.dart';

/// 요청자 ↔ 도우미 1:1 채팅 (요청 하나마다 하나).
///  - 상대가 보낸 메시지는 실시간(WebSocket)으로 받고, 연결이 끊겨 있으면 몇 초마다 새로 확인한다.
///  - 끝난(완료/취소) 요청의 채팅은 읽기만 된다.
class ChatScreen extends StatefulWidget {
  const ChatScreen({super.key, required this.requestId, this.requestTitle = '', this.peerName = ''});

  final int requestId;
  final String requestTitle;
  final String peerName;

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final TextEditingController input = TextEditingController();
  final ScrollController scroll = ScrollController();
  List<Map<String, dynamic>> messages = [];
  String peerName = '';
  String? peerEmoji; // 상대의 프리미엄 이모티콘 (없으면 null)
  String? myEmoji; // 내 프리미엄 이모티콘
  bool canWrite = true;
  bool hasMore = false;
  bool loading = true;
  bool sending = false;
  String? error;
  StreamSubscription<Map<String, dynamic>>? sub;
  Timer? poll;

  int? get lastId => messages.isEmpty ? null : (messages.last['id'] as num).toInt();

  @override
  void initState() {
    super.initState();
    peerName = widget.peerName;
    Realtime.i.openChatRequestId = widget.requestId; // 이 방의 새 메시지는 읽지 않음으로 세지 않는다
    load();
    sub = Realtime.i.chatEvents.listen((e) {
      if ((e['requestId'] as num?)?.toInt() != widget.requestId || !mounted) return;
      addMessage(asMap(e['message']));
      syncRead(); // 보고 있는 동안 도착한 메시지는 바로 읽음 처리
    });
    // 실시간 연결이 끊겨 있을 때를 위한 안전장치
    poll = Timer.periodic(const Duration(seconds: 5), (_) {
      if (!Realtime.i.connected && mounted) refreshNew();
    });
  }

  @override
  void dispose() {
    sub?.cancel();
    poll?.cancel();
    if (Realtime.i.openChatRequestId == widget.requestId) Realtime.i.openChatRequestId = null;
    Realtime.i.refreshChatUnread(); // 나가면서 배지를 서버 값으로 맞춘다
    input.dispose();
    scroll.dispose();
    super.dispose();
  }

  /// 서버에 "여기까지 읽었다"를 알리고, 내 전체 읽지 않은 개수를 받아 배지에 반영
  Future<void> syncRead() async {
    try {
      final res = await Api.i.call('POST', '/requests/${widget.requestId}/messages/read', body: <String, dynamic>{});
      final n = res['total'];
      if (n is num) Realtime.i.setChatUnread(n.toInt());
    } on ApiException {
      // 다음 기회에
    }
  }

  void addMessage(Map<String, dynamic> m) {
    final id = (m['id'] as num?)?.toInt();
    if (id == null || messages.any((x) => (x['id'] as num).toInt() == id)) return;
    setState(() => messages = [...messages, m]);
  }

  void applyRoom(Map<String, dynamic> res) {
    final peer = asMap(res['peer']);
    if ('${peer['nickname'] ?? ''}'.isNotEmpty) peerName = '${peer['nickname']}';
    peerEmoji = peer['emoji'] is String && (peer['emoji'] as String).isNotEmpty ? peer['emoji'] as String : null;
    final me = asMap(res['me']);
    myEmoji = me['emoji'] is String && (me['emoji'] as String).isNotEmpty ? me['emoji'] as String : null;
    canWrite = res['canWrite'] == true;
  }

  Future<void> load() async {
    try {
      final res = await Api.i.call('GET', '/requests/${widget.requestId}/messages', query: {'limit': '50'});
      if (!mounted) return;
      final raw = res['messages'];
      setState(() {
        applyRoom(res);
        messages = raw is List ? raw.map((e) => asMap(e)).toList() : [];
        hasMore = res['hasMore'] == true;
        loading = false;
        error = null;
      });
      Realtime.i.refreshChatUnread(); // 서버가 이 방을 읽음 처리했으니 배지 갱신
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        error = e.message;
        loading = false;
      });
    }
  }

  Future<void> refreshNew() async {
    final after = lastId;
    if (after == null) return load();
    try {
      final res = await Api.i.call('GET', '/requests/${widget.requestId}/messages', query: {'after': '$after', 'limit': '100'});
      if (!mounted) return;
      final raw = res['messages'];
      final fresh = raw is List ? raw.map((e) => asMap(e)).toList() : <Map<String, dynamic>>[];
      setState(() {
        applyRoom(res);
        for (final m in fresh) {
          if (!messages.any((x) => (x['id'] as num).toInt() == (m['id'] as num).toInt())) messages = [...messages, m];
        }
      });
    } on ApiException {
      // 다음 기회에 다시 확인
    }
  }

  Future<void> loadOlder() async {
    if (messages.isEmpty) return;
    final before = (messages.first['id'] as num).toInt();
    try {
      final res = await Api.i.call('GET', '/requests/${widget.requestId}/messages', query: {'before': '$before', 'limit': '50'});
      if (!mounted) return;
      final raw = res['messages'];
      final older = raw is List ? raw.map((e) => asMap(e)).toList() : <Map<String, dynamic>>[];
      setState(() {
        messages = [...older, ...messages];
        hasMore = res['hasMore'] == true;
      });
    } on ApiException catch (e) {
      toast(e.message);
    }
  }

  void toast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  Future<void> send() async {
    final text = input.text.trim();
    if (text.isEmpty || sending) return;
    setState(() => sending = true);
    try {
      final res = await Api.i.call('POST', '/requests/${widget.requestId}/messages', body: {'body': text});
      input.clear();
      addMessage(asMap(res['message']));
      if (scroll.hasClients) scroll.jumpTo(0);
    } on ApiException catch (e) {
      toast(e.message);
      if (e.code == 'CHAT_CLOSED' || e.code == 'CHAT_NOT_AVAILABLE') await load();
    } finally {
      if (mounted) setState(() => sending = false);
    }
  }

  String timeText(Object? iso) {
    final t = DateTime.tryParse('$iso')?.toLocal();
    if (t == null) return '';
    final h = t.hour.toString().padLeft(2, '0');
    final m = t.minute.toString().padLeft(2, '0');
    return '$h:$m';
  }

  /// showEmoji: 같은 사람이 연달아 보낸 메시지 묶음의 마지막 말풍선에만 그 사람의 프리미엄 이모티콘을 붙인다
  Widget bubble(Map<String, dynamic> m, {bool showEmoji = false}) {
    final mine = m['mine'] == true;
    final emoji = showEmoji ? (mine ? myEmoji : peerEmoji) : null;
    final maxW = MediaQuery.of(context).size.width * 0.75;
    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            if (!mine && emoji != null) Padding(padding: const EdgeInsets.only(right: 4), child: AnimatedEmoji(emoji, size: 20)),
            if (mine) Padding(padding: const EdgeInsets.only(right: 6), child: Text(timeText(m['createdAt']), style: TextStyle(fontSize: 10, color: AppColors.inkSoft))),
            Flexible(
              child: Container(
                constraints: BoxConstraints(maxWidth: maxW),
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                decoration: BoxDecoration(
                  color: mine ? AppColors.accent : AppColors.card,
                  borderRadius: BorderRadius.only(
                    topLeft: const Radius.circular(18),
                    topRight: const Radius.circular(18),
                    bottomLeft: Radius.circular(mine ? 18 : 4),
                    bottomRight: Radius.circular(mine ? 4 : 18),
                  ),
                ),
                child: SelectableText('${m['body'] ?? ''}', style: TextStyle(fontSize: 15, height: 1.4, color: mine ? Colors.white : AppColors.ink)),
              ),
            ),
            if (!mine) Padding(padding: const EdgeInsets.only(left: 6), child: Text(timeText(m['createdAt']), style: TextStyle(fontSize: 10, color: AppColors.inkSoft))),
            if (mine && emoji != null) Padding(padding: const EdgeInsets.only(left: 4), child: AnimatedEmoji(emoji, size: 20)),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final reversed = messages.reversed.toList();
    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            MemberTap( // 상대 닉네임을 누르면 간략 프로필
              nickname: peerName,
              child: peerName.isEmpty
                  ? const Text('채팅', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700))
                  : Text.rich(
                      TextSpan(children: nameSpans({'nickname': peerName, 'emoji': peerEmoji}, emojiSize: 18)),
                      style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700),
                    ),
            ),
            if (widget.requestTitle.isNotEmpty)
              Text(widget.requestTitle, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: AppColors.inkSoft)),
          ],
        ),
      ),
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: Builder(builder: (context) {
                if (loading) return const Center(child: CircularProgressIndicator());
                if (error != null && messages.isEmpty) {
                  return Center(
                    child: Padding(
                      padding: const EdgeInsets.all(24),
                      child: Column(mainAxisSize: MainAxisSize.min, children: [
                        Text(error!, textAlign: TextAlign.center),
                        const SizedBox(height: 12),
                        FilledButton(onPressed: () { setState(() => loading = true); load(); }, child: const Text('다시 시도')),
                      ]),
                    ),
                  );
                }
                if (messages.isEmpty) {
                  return Center(
                    child: Padding(
                      padding: EdgeInsets.all(24),
                      child: Text('아직 대화가 없어요.\n먼저 인사를 건네 보세요.', textAlign: TextAlign.center, style: TextStyle(color: AppColors.inkSoft, height: 1.5)),
                    ),
                  );
                }
                return ListView.builder(
                  controller: scroll,
                  reverse: true, // 가장 최근 메시지가 아래에 붙는다
                  padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.md, Gap.lg, Gap.md),
                  itemCount: reversed.length + (hasMore ? 1 : 0),
                  itemBuilder: (context, i) {
                    if (i == reversed.length) {
                      return TextButton(onPressed: loadOlder, child: const Text('이전 대화 더 보기'));
                    }
                    // reversed 는 최신이 앞. 바로 앞(i-1, 더 최근)이 같은 사람이면 묶음의 마지막이 아니다
                    final m = reversed[i];
                    final newer = i > 0 ? reversed[i - 1] : null;
                    final lastOfRun = newer == null || (newer['mine'] == true) != (m['mine'] == true);
                    return bubble(m, showEmoji: lastOfRun);
                  },
                );
              }),
            ),
            if (!canWrite)
              Container(
                width: double.infinity,
                color: AppColors.card,
                padding: const EdgeInsets.all(Gap.lg),
                child: Text('끝난 요청이라 대화를 읽기만 할 수 있어요.',
                    textAlign: TextAlign.center, style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft)),
              )
            else
              Container(
                color: AppColors.card,
                padding: const EdgeInsets.fromLTRB(Gap.md, Gap.sm, Gap.sm, Gap.sm),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Expanded(
                      child: TextField(
                        controller: input,
                        minLines: 1,
                        maxLines: 4,
                        maxLength: 1000,
                        textInputAction: TextInputAction.newline,
                        decoration: const InputDecoration(hintText: '메시지 입력', counterText: ''),
                      ),
                    ),
                    const SizedBox(width: Gap.sm),
                    IconButton.filled(
                      style: IconButton.styleFrom(minimumSize: const Size(48, 48), backgroundColor: AppColors.accent, foregroundColor: Colors.white),
                      tooltip: '보내기',
                      onPressed: sending ? null : send,
                      icon: const Icon(Icons.send_rounded),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}
