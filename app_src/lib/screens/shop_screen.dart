import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:qr_flutter/qr_flutter.dart';

import '../app_state.dart';
import '../services/api.dart';
import '../theme.dart';
import '../widgets/join_group.dart';
import '../widgets/request_widgets.dart';
import '../widgets/ui.dart';
import 'mock_ad_screen.dart';

// ------------------------------------------------------------------ 공통

/// 카테고리별 대표 아이콘/색 (상품 이미지 대신 쓰는 타일)
class _Cat {
  const _Cat(this.icon, this.color);
  final IconData icon;
  final Color color;
}

const Map<String, _Cat> _cats = {
  'cafe': _Cat(Icons.local_cafe_rounded, Color(0xFF9C6B3F)),
  'convenience': _Cat(Icons.storefront_rounded, Color(0xFF03B26C)),
  'bakery': _Cat(Icons.bakery_dining_rounded, Color(0xFFF08C00)),
  'dessert': _Cat(Icons.icecream_rounded, Color(0xFFE6488F)),
  'food': _Cat(Icons.lunch_dining_rounded, Color(0xFFF04452)),
  'culture': _Cat(Icons.local_activity_rounded, Color(0xFF8B5CF6)),
};

_Cat _catOf(Object? code) => _cats['$code'] ?? const _Cat(Icons.card_giftcard_rounded, Color(0xFF3182F6));

String _p(Object? v) => fmtNum(v is num ? v.toInt() : int.tryParse('$v') ?? 0);

/// 상품 그림 자리: 카테고리 색의 연한 바탕 + 큰 아이콘
class ProductTile extends StatelessWidget {
  const ProductTile({super.key, required this.category, this.height = 120, this.radius = 14, this.dim = false});

  final Object? category;
  final double height;
  final double radius;
  final bool dim;

  @override
  Widget build(BuildContext context) {
    final c = _catOf(category);
    final color = dim ? AppColors.inkMute : c.color;
    return Container(
      height: height,
      decoration: BoxDecoration(
        color: color.withValues(alpha: AppColors.dark ? 0.2 : 0.1),
        borderRadius: BorderRadius.circular(radius),
      ),
      alignment: Alignment.center,
      child: Icon(c.icon, size: height * 0.42, color: color),
    );
  }
}

Widget _badge(Object? badge) {
  if (badge == 'best') return Pill('인기', color: AppColors.live, background: AppColors.liveSoft);
  if (badge == 'new') return Pill('NEW', color: AppColors.accent, background: AppColors.accentSoft);
  return const SizedBox.shrink();
}

// ------------------------------------------------------------------ 상점 첫 화면

class ShopScreen extends StatefulWidget {
  const ShopScreen({super.key, required this.state, this.version = 0});

  final AppState state;
  final int version;

  @override
  State<ShopScreen> createState() => _ShopScreenState();
}

class _ShopScreenState extends State<ShopScreen> {
  Map<String, dynamic>? data;
  String? error;
  String? category; // null = 전체

  @override
  void initState() {
    super.initState();
    widget.state.addListener(_onState);
    load();
  }

  bool? _member;
  void _onState() {
    if (!mounted || _member == widget.state.isMember) return;
    _member = widget.state.isMember;
    load(); // 가입하면 배너를 치우고 교환 가능 횟수 등을 새로 불러온다
  }

  @override
  void dispose() {
    widget.state.removeListener(_onState);
    super.dispose();
  }

  @override
  void didUpdateWidget(ShopScreen old) {
    super.didUpdateWidget(old);
    if (old.version != widget.version) load();
  }

  Future<void> load() async {
    try {
      final r = await Api.i.call('GET', '/shop');
      if (!mounted) return;
      setState(() {
        data = r;
        error = null;
      });
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    }
  }

  List<Map<String, dynamic>> _list(Object? raw) => raw is List ? raw.map((e) => asMap(e)).toList() : [];

  Future<void> openProduct(Map<String, dynamic> p) async {
    final d = data;
    if (d == null) return;
    await Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (_) => ProductScreen(state: widget.state, product: p, shop: d),
    ));
    await load();
  }

  Future<void> openWallet() async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const GifticonsScreen()));
    await load();
  }

  @override
  Widget build(BuildContext context) {
    final d = data;
    return Scaffold(
      appBar: AppBar(
        title: const Text('상점'),
        actions: [
          IconButton(
            tooltip: '기프티콘 보관함',
            onPressed: openWallet,
            icon: Badge(
              isLabelVisible: ((d?['activeGifticons'] as num?) ?? 0) > 0,
              label: Text('${d?['activeGifticons'] ?? 0}'),
              child: const Icon(Icons.confirmation_number_outlined),
            ),
          ),
          const SizedBox(width: 4),
        ],
      ),
      body: d == null
          ? Center(
              child: error == null
                  ? const CircularProgressIndicator()
                  : Column(mainAxisSize: MainAxisSize.min, children: [
                      Text(error!, style: TextStyle(color: AppColors.inkSoft)),
                      const SizedBox(height: Gap.md),
                      OutlinedButton(onPressed: load, child: const Text('다시 시도')),
                    ]),
            )
          : RefreshIndicator(onRefresh: load, child: _body(d)),
    );
  }

  Widget _body(Map<String, dynamic> d) {
    final products = _list(d['products']);
    final cats = _list(d['categories']);
    final shown = category == null ? products : products.where((p) => p['category'] == category).toList();
    final best = products.where((p) => p['badge'] == 'best').toList();
    final left = ((d['dailyLimit'] as num?) ?? 0).toInt() - ((d['usedToday'] as num?) ?? 0).toInt();

    return CustomScrollView(
      physics: const AlwaysScrollableScrollPhysics(),
      slivers: [
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.xs, Gap.lg, 0),
          sliver: SliverList.list(children: [
            if (!widget.state.isMember) JoinGroupBanner(state: widget.state),
            // 잔액 (토스식: 숫자를 크게)
            RaisedCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('쓸 수 있는 포인트', style: TextStyle(fontSize: AppType.sub, color: AppColors.inkSoft, fontWeight: FontWeight.w500)),
                  const SizedBox(height: 6),
                  Text('${_p(d['balance'])}P',
                      style: TextStyle(fontSize: 30, fontWeight: FontWeight.w700, color: AppColors.ink, letterSpacing: -0.8)),
                  const SizedBox(height: Gap.lg),
                  Row(
                    children: [
                      Expanded(
                        child: _miniInfo(Icons.today_rounded, left > 0 ? '오늘 $left번 더 교환할 수 있어요' : '오늘 교환은 끝났어요 (내일 다시)'),
                      ),
                    ],
                  ),
                  const SizedBox(height: Gap.sm),
                  InkWell(
                    onTap: openWallet,
                    borderRadius: BorderRadius.circular(8),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 2),
                      child: Row(
                        children: [
                          Expanded(child: _miniInfo(Icons.confirmation_number_outlined, '내 기프티콘 ${d['activeGifticons'] ?? 0}장')),
                          Icon(Icons.chevron_right_rounded, color: AppColors.inkMute, size: 20),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const DemoBanner(text: '기프티콘은 시연용 모의 코드로 발급돼요. 실제 매장에서는 쓸 수 없어요.'),
          ]),
        ),
        // 카테고리 (메타식 알약 탭)
        SliverToBoxAdapter(
          child: SizedBox(
            height: 44,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: Gap.lg),
              children: [
                _chip(null, '전체'),
                for (final c in cats) _chip('${c['code']}', '${c['name']}'),
              ],
            ),
          ),
        ),
        if (category == null && best.isNotEmpty) ...[
          const SliverPadding(
            padding: EdgeInsets.symmetric(horizontal: Gap.lg),
            sliver: SliverToBoxAdapter(child: SectionLabel('지금 인기 있는 기프티콘')),
          ),
          SliverToBoxAdapter(
            child: SizedBox(
              height: 214,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: Gap.lg),
                itemCount: best.length,
                separatorBuilder: (_, __) => const SizedBox(width: Gap.sm),
                itemBuilder: (_, i) => SizedBox(width: 160, child: _ProductCard(product: best[i], onTap: () => openProduct(best[i]))),
              ),
            ),
          ),
        ],
        SliverPadding(
          padding: const EdgeInsets.symmetric(horizontal: Gap.lg),
          sliver: SliverToBoxAdapter(
            child: SectionLabel(category == null ? '전체 상품' : (cats.firstWhere((c) => c['code'] == category, orElse: () => {})['name'] ?? '상품').toString(),
                trailing: Text('${shown.length}개', style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft))),
          ),
        ),
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(Gap.lg, 0, Gap.lg, Gap.xxxl),
          sliver: SliverGrid(
            gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
              maxCrossAxisExtent: 220,
              mainAxisSpacing: Gap.sm,
              crossAxisSpacing: Gap.sm,
              mainAxisExtent: 214,
            ),
            delegate: SliverChildBuilderDelegate(
              (_, i) => _ProductCard(product: shown[i], onTap: () => openProduct(shown[i])),
              childCount: shown.length,
            ),
          ),
        ),
      ],
    );
  }

  Widget _miniInfo(IconData icon, String text) => Row(
        children: [
          Icon(icon, size: 16, color: AppColors.inkSoft),
          const SizedBox(width: 6),
          Flexible(child: Text(text, style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft))),
        ],
      );

  Widget _chip(String? code, String label) => Padding(
        padding: const EdgeInsets.only(right: Gap.sm),
        child: ChoiceChip(label: Text(label), selected: category == code, onSelected: (_) => setState(() => category = code)),
      );
}

class _ProductCard extends StatelessWidget {
  const _ProductCard({required this.product, required this.onTap});

  final Map<String, dynamic> product;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return RaisedCard(
      margin: EdgeInsets.zero,
      padding: const EdgeInsets.all(Gap.md),
      onTap: onTap,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Stack(
            children: [
              ProductTile(category: product['category'], height: 104),
              Positioned(left: 8, top: 8, child: _badge(product['badge'])),
            ],
          ),
          const SizedBox(height: Gap.md),
          Text('${product['vendor'] ?? ''}', style: TextStyle(fontSize: AppType.micro, color: AppColors.inkSoft)),
          const SizedBox(height: 2),
          Text('${product['name'] ?? ''}',
              maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: AppType.sub, fontWeight: FontWeight.w500)),
          const Spacer(),
          Text('${_p(product['pricePoints'])}P',
              style: TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w700, color: AppColors.ink, letterSpacing: -0.2)),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ 상품 상세 + 교환

class ProductScreen extends StatefulWidget {
  const ProductScreen({super.key, required this.state, required this.product, required this.shop});

  final AppState state;
  final Map<String, dynamic> product;
  final Map<String, dynamic> shop;

  @override
  State<ProductScreen> createState() => _ProductScreenState();
}

class _ProductScreenState extends State<ProductScreen> {
  bool busy = false;

  Map<String, dynamic> get p => widget.product;

  void toast(String m) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

  Future<void> buy() async {
    final premium = asMap(widget.state.me['premium'])['active'] == true; // 프리미엄은 광고 면제
    final price = (p['pricePoints'] as num).toInt();
    final ok = await showModalBottomSheet<bool>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(Gap.xxl, 0, Gap.xxl, Gap.xl),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('${p['name']}', style: Theme.of(ctx).textTheme.titleLarge),
              const SizedBox(height: 4),
              Text('${_p(price)}P 를 쓰고 기프티콘으로 바꿀까요?', style: TextStyle(fontSize: AppType.body, color: AppColors.inkSoft)),
              const SizedBox(height: Gap.lg),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(Gap.lg),
                decoration: BoxDecoration(color: AppColors.card2, borderRadius: BorderRadius.circular(kControlRadius)),
                child: Text(
                    premium
                        ? '프리미엄 회원은 광고 없이 바로 교환돼요.\n교환한 기프티콘은 취소·환불할 수 없어요.'
                        : '교환 전에 짧은 광고를 한 번 봐요. 광고 수익으로 기프티콘 비용을 마련해요.\n교환한 기프티콘은 취소·환불할 수 없어요.',
                    style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft, height: 1.55)),
              ),
              const SizedBox(height: Gap.xl),
              Row(
                children: [
                  Expanded(child: OutlinedButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('취소'))),
                  const SizedBox(width: Gap.sm),
                  Expanded(flex: 2, child: FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: Text(premium ? '교환하기' : '광고 보고 교환하기'))),
                ],
              ),
            ],
          ),
        ),
      ),
    );
    if (ok != true || !mounted) return;
    // 프리미엄은 광고 없이 바로 교환 (서버도 프리미엄이면 광고를 확인하지 않는다)
    Map<String, dynamic>? ad;
    if (!premium) {
      ad = await Navigator.of(context).push<Map<String, dynamic>>(
        MaterialPageRoute<Map<String, dynamic>>(builder: (_) => const MockAdScreen(placement: 'exchange_gate')),
      );
      if (ad == null || ad['id'] == null || !mounted) return;
    }
    setState(() => busy = true);
    try {
      final res = await Api.i.call('POST', '/shop/purchase', body: {'productId': p['id'], if (ad != null) 'adLogId': ad['id']});
      widget.state.loadMe();
      if (!mounted) return;
      await Navigator.of(context).pushReplacement(MaterialPageRoute<void>(
        builder: (_) => GifticonScreen(gifticon: asMap(res['gifticon']), justIssued: true),
      ));
    } on ApiException catch (e) {
      toast(e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final bal = ((widget.shop['balance'] as num?) ?? 0).toInt();
    final price = ((p['pricePoints'] as num?) ?? 0).toInt();
    final left = ((widget.shop['dailyLimit'] as num?) ?? 0).toInt() - ((widget.shop['usedToday'] as num?) ?? 0).toInt();
    final enough = bal >= price;
    final canBuy = enough && left > 0 && !busy;
    final label = busy
        ? '교환하는 중…'
        : !enough
            ? '${_p(price - bal)}P 더 모으면 교환할 수 있어요'
            : left <= 0
                ? '오늘 교환은 끝났어요'
                : '${_p(price)}P로 교환하기';

    return Scaffold(
      backgroundColor: AppColors.card,
      appBar: AppBar(backgroundColor: AppColors.card),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(Gap.xl, 0, Gap.xl, Gap.xxl),
        children: [
          Stack(children: [
            ProductTile(category: p['category'], height: 220, radius: 20),
            Positioned(left: 14, top: 14, child: _badge(p['badge'])),
          ]),
          const SizedBox(height: Gap.xl),
          Text('${p['vendor'] ?? ''}', style: TextStyle(fontSize: AppType.sub, color: AppColors.inkSoft)),
          const SizedBox(height: 4),
          Text('${p['name'] ?? ''}', style: Theme.of(context).textTheme.headlineSmall),
          const SizedBox(height: Gap.sm),
          Text('${_p(price)}P', style: TextStyle(fontSize: 26, fontWeight: FontWeight.w700, color: AppColors.ink, letterSpacing: -0.6)),
          const SizedBox(height: Gap.xxl),
          Divider(color: AppColors.line),
          const SizedBox(height: Gap.md),
          _row('사용처', '${p['vendor'] ?? ''}'),
          _row('상품 금액', '${_p(p['faceValueWon'])}원'),
          _row('유효기간', '교환일로부터 ${p['validDays'] ?? 90}일'),
          _row('내 포인트', '${_p(bal)}P', color: enough ? null : AppColors.danger),
          if ('${p['description'] ?? ''}'.isNotEmpty) ...[
            const SizedBox(height: Gap.lg),
            Text('${p['description']}', style: TextStyle(fontSize: AppType.sub, color: AppColors.inkSoft, height: 1.6)),
          ],
          const SizedBox(height: Gap.xl),
          const DemoBanner(text: '시연용 기능이에요. 발급되는 코드는 실제 매장에서 쓸 수 없어요.'),
        ],
      ),
      bottomNavigationBar: SafeArea(
        child: Container(
          padding: const EdgeInsets.fromLTRB(Gap.xl, Gap.md, Gap.xl, Gap.md),
          decoration: BoxDecoration(color: AppColors.card, border: Border(top: BorderSide(color: AppColors.line))),
          child: FilledButton(onPressed: canBuy ? buy : null, child: Text(label)),
        ),
      ),
    );
  }

  Widget _row(String k, String v, {Color? color}) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 7),
        child: Row(
          children: [
            SizedBox(width: 88, child: Text(k, style: TextStyle(fontSize: AppType.body, color: AppColors.inkSoft))),
            Expanded(
              child: Text(v,
                  textAlign: TextAlign.right,
                  style: TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w500, color: color ?? AppColors.ink)),
            ),
          ],
        ),
      );
}

// ------------------------------------------------------------------ 기프티콘 보관함

class GifticonsScreen extends StatefulWidget {
  const GifticonsScreen({super.key});

  @override
  State<GifticonsScreen> createState() => _GifticonsScreenState();
}

class _GifticonsScreenState extends State<GifticonsScreen> {
  List<Map<String, dynamic>>? items;
  String? error;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final r = await Api.i.call('GET', '/shop/gifticons');
      if (!mounted) return;
      final raw = r['gifticons'];
      setState(() {
        items = raw is List ? raw.map((e) => asMap(e)).toList() : [];
        error = null;
      });
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    }
  }

  Future<void> open(Map<String, dynamic> g) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => GifticonScreen(gifticon: g)));
    await load();
  }

  Widget list(List<Map<String, dynamic>> xs, String empty) {
    if (xs.isEmpty) {
      return ListView(children: [EmptyState(icon: Icons.confirmation_number_outlined, title: empty, subtitle: '상점에서 포인트로 기프티콘을 교환해 보세요')]);
    }
    return ListView.builder(
      padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.md, Gap.lg, Gap.xxxl),
      itemCount: xs.length,
      itemBuilder: (_, i) => _GifticonRow(g: xs[i], onTap: () => open(xs[i])),
    );
  }

  @override
  Widget build(BuildContext context) {
    final xs = items;
    final active = xs?.where((g) => g['status'] == 'active').toList() ?? [];
    final past = xs?.where((g) => g['status'] != 'active').toList() ?? [];
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('기프티콘 보관함'),
          bottom: TabBar(tabs: [Tab(text: '사용 가능 ${active.length}'), Tab(text: '지난 기프티콘 ${past.length}')]),
        ),
        body: xs == null
            ? Center(child: error == null ? const CircularProgressIndicator() : Text(error!))
            : TabBarView(children: [
                RefreshIndicator(onRefresh: load, child: list(active, '사용할 수 있는 기프티콘이 없어요')),
                RefreshIndicator(onRefresh: load, child: list(past, '지난 기프티콘이 없어요')),
              ]),
      ),
    );
  }
}

String _dday(Object? iso) {
  final t = iso == null ? null : DateTime.tryParse('$iso');
  if (t == null) return '';
  final today = DateTime.now();
  final d = DateTime(t.toLocal().year, t.toLocal().month, t.toLocal().day).difference(DateTime(today.year, today.month, today.day)).inDays;
  if (d < 0) return '만료';
  if (d == 0) return 'D-DAY';
  return 'D-$d';
}

String _date(Object? iso) {
  final t = iso == null ? null : DateTime.tryParse('$iso');
  if (t == null) return '-';
  final l = t.toLocal();
  return '${l.year}.${l.month.toString().padLeft(2, '0')}.${l.day.toString().padLeft(2, '0')}';
}

class _GifticonRow extends StatelessWidget {
  const _GifticonRow({required this.g, required this.onTap});

  final Map<String, dynamic> g;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final active = g['status'] == 'active';
    final dday = _dday(g['expiresAt']);
    final soon = active && (dday == 'D-DAY' || (dday.startsWith('D-') && (int.tryParse(dday.substring(2)) ?? 99) <= 7));
    return RaisedCard(
      onTap: onTap,
      padding: const EdgeInsets.all(Gap.lg),
      child: Row(
        children: [
          SizedBox(width: 64, child: ProductTile(category: g['category'], height: 64, radius: 12, dim: !active)),
          const SizedBox(width: Gap.lg),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('${g['vendor'] ?? ''}', style: TextStyle(fontSize: AppType.micro, color: AppColors.inkSoft)),
                const SizedBox(height: 2),
                Text('${g['name'] ?? ''}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w600, color: active ? AppColors.ink : AppColors.inkSoft)),
                const SizedBox(height: 4),
                Text('${_date(g['expiresAt'])} 까지', style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft)),
              ],
            ),
          ),
          if (active)
            StatePill(dday, color: soon ? AppColors.live : AppColors.accent, background: soon ? AppColors.liveSoft : AppColors.accentSoft)
          else
            StatePill(g['status'] == 'used' ? '사용 완료' : '기간 만료', color: AppColors.inkSoft, background: AppColors.card2),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ 기프티콘 한 장 (매장에서 보여 주는 화면)

class GifticonScreen extends StatefulWidget {
  const GifticonScreen({super.key, required this.gifticon, this.justIssued = false});

  final Map<String, dynamic> gifticon;
  final bool justIssued;

  @override
  State<GifticonScreen> createState() => _GifticonScreenState();
}

class _GifticonScreenState extends State<GifticonScreen> {
  late Map<String, dynamic> g = widget.gifticon;
  bool busy = false;

  String get grouped {
    final c = '${g['code'] ?? ''}';
    final b = StringBuffer();
    for (var i = 0; i < c.length; i++) {
      if (i > 0 && i % 4 == 0) b.write(' ');
      b.write(c[i]);
    }
    return b.toString();
  }

  Future<void> setUsed(bool used) async {
    setState(() => busy = true);
    try {
      final r = await Api.i.call('POST', '/shop/gifticons/${g['id']}/used', body: {'used': used});
      if (mounted) setState(() => g = asMap(r['gifticon']));
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final active = g['status'] == 'active';
    final used = g['status'] == 'used';
    return Scaffold(
      appBar: AppBar(title: Text(widget.justIssued ? '교환 완료' : '기프티콘')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.sm, Gap.lg, Gap.xxxl),
        children: [
          if (widget.justIssued)
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 0, 4, Gap.lg),
              child: Row(
                children: [
                  Icon(Icons.check_circle_rounded, color: AppColors.ok),
                  const SizedBox(width: Gap.sm),
                  Expanded(
                    child: Text('기프티콘이 보관함에 들어갔어요',
                        style: TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w600, color: AppColors.ink)),
                  ),
                ],
              ),
            ),
          // 티켓 모양 카드
          Container(
            decoration: BoxDecoration(color: AppColors.card, borderRadius: BorderRadius.circular(20)),
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.all(Gap.xl),
                  child: Row(
                    children: [
                      SizedBox(width: 56, child: ProductTile(category: g['category'], height: 56, radius: 12, dim: !active)),
                      const SizedBox(width: Gap.lg),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('${g['vendor'] ?? ''}', style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft)),
                            const SizedBox(height: 2),
                            Text('${g['name'] ?? ''}', style: const TextStyle(fontSize: AppType.title, fontWeight: FontWeight.w700)),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                _Perforation(color: Theme.of(context).scaffoldBackgroundColor),
                Padding(
                  padding: const EdgeInsets.all(Gap.xxl),
                  child: Column(
                    children: [
                      Opacity(
                        opacity: active ? 1 : 0.25,
                        child: Container(
                          padding: const EdgeInsets.all(Gap.md),
                          decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(12)),
                          child: QrImageView(data: '${g['code'] ?? ''}', size: 180, backgroundColor: Colors.white),
                        ),
                      ),
                      const SizedBox(height: Gap.lg),
                      GestureDetector(
                        onLongPress: () {
                          Clipboard.setData(ClipboardData(text: '${g['code'] ?? ''}'));
                          ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('번호를 복사했어요')));
                        },
                        child: Text(grouped,
                            style: TextStyle(
                              fontSize: 22,
                              fontWeight: FontWeight.w700,
                              letterSpacing: 1.5,
                              color: active ? AppColors.ink : AppColors.inkMute,
                              fontFeatures: const [FontFeature.tabularFigures()],
                            )),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        used ? '${_date(g['usedAt'])} 사용 완료' : (active ? '${_date(g['expiresAt'])} 까지 · ${_dday(g['expiresAt'])}' : '기간이 지났어요'),
                        style: TextStyle(fontSize: AppType.caption, color: active ? AppColors.inkSoft : AppColors.danger),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: Gap.lg),
          RaisedCard(
            padding: const EdgeInsets.symmetric(horizontal: Gap.xl, vertical: Gap.md),
            child: Column(
              children: [
                _kv('상품 금액', '${_p(g['faceValueWon'])}원'),
                _kv('교환일', _date(g['createdAt'])),
                _kv('유효기간', _date(g['expiresAt'])),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 0, 4, Gap.lg),
            child: Text('매장 직원에게 QR 이나 번호를 보여 주세요. 번호를 길게 누르면 복사돼요.\n시연용 모의 코드라 실제 매장에서는 쓸 수 없어요.',
                style: TextStyle(fontSize: AppType.caption, color: AppColors.inkSoft, height: 1.55)),
          ),
          if (active)
            OutlinedButton(onPressed: busy ? null : () => setUsed(true), child: const Text('사용 완료로 표시')),
          if (used)
            TextButton(onPressed: busy ? null : () => setUsed(false), child: const Text('아직 안 썼어요 (되돌리기)')),
        ],
      ),
    );
  }

  Widget _kv(String k, String v) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 7),
        child: Row(
          children: [
            Text(k, style: TextStyle(fontSize: AppType.body, color: AppColors.inkSoft)),
            const Spacer(),
            Text(v, style: const TextStyle(fontSize: AppType.body, fontWeight: FontWeight.w500)),
          ],
        ),
      );
}

/// 티켓 절취선 (양쪽 반원 홈 + 점선)
class _Perforation extends StatelessWidget {
  const _Perforation({required this.color});

  final Color color;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 20,
      child: Row(
        children: [
          Container(width: 10, height: 20, decoration: BoxDecoration(color: color, borderRadius: const BorderRadius.horizontal(right: Radius.circular(10)))),
          Expanded(
            child: LayoutBuilder(builder: (context, c) {
              final n = (c.maxWidth / 10).floor();
              return Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: List.generate(n, (_) => Container(width: 5, height: 1.5, color: AppColors.line)),
              );
            }),
          ),
          Container(width: 10, height: 20, decoration: BoxDecoration(color: color, borderRadius: const BorderRadius.horizontal(left: Radius.circular(10)))),
        ],
      ),
    );
  }
}
