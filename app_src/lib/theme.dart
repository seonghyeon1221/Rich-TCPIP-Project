import 'package:flutter/material.dart';

import 'services/store.dart';

/// 리치 디자인 시스템
///
/// 원칙 (토스형 미니멀)
///  - 회색 바탕 위 흰 면. 그림자·그라데이션 없이 "면과 여백"으로 구역을 나눈다.
///  - 색은 의미가 있을 때만: 파랑 = 행동/선택, 주황 = 포인트, 초록 = 완료, 빨강 = 진행/위험.
///  - 글자는 Pretendard 한 가족, 굵기는 400/500/600/700 네 단계만 쓴다.
///  - 간격은 4의 배수 (4, 8, 12, 16, 20, 24, 32).

/// 색 한 벌 (라이트 / 다크). 값만 담는다.
class Palette {
  const Palette({
    required this.brightness,
    required this.bg,
    required this.card,
    required this.card2,
    required this.line,
    required this.accent,
    required this.accentSoft,
    required this.gold,
    required this.goldSoft,
    required this.ok,
    required this.okSoft,
    required this.live,
    required this.liveSoft,
    required this.ink,
    required this.inkSoft,
    required this.inkMute,
    required this.danger,
  });

  final Brightness brightness;
  final Color bg; // 화면 배경 (연회색)
  final Color card; // 면 (흰색)
  final Color card2; // 면 안의 한 단계 진한 칸 (입력창, 보조 버튼, 통계 칸)
  final Color line; // 구분선 (꼭 필요할 때만)
  final Color accent; // 행동/선택 (파랑)
  final Color accentSoft;
  final Color gold; // 포인트(P)/프리미엄/업적 (주황)
  final Color goldSoft;
  final Color ok; // 완료/성공 (초록)
  final Color okSoft;
  final Color live; // 진행 중 (빨강)
  final Color liveSoft;
  final Color ink; // 본문 글자
  final Color inkSoft; // 보조 글자
  final Color inkMute; // 가장 옅은 글자 (힌트, 비활성)
  final Color danger;

  static const Palette light = Palette(
    brightness: Brightness.light,
    bg: Color(0xFFF2F4F6),
    card: Color(0xFFFFFFFF),
    card2: Color(0xFFF2F4F6),
    line: Color(0xFFE5E8EB),
    accent: Color(0xFF3182F6),
    accentSoft: Color(0xFFE8F3FF),
    gold: Color(0xFFF08C00),
    goldSoft: Color(0xFFFFF4E0),
    ok: Color(0xFF03B26C),
    okSoft: Color(0xFFE5F8EF),
    live: Color(0xFFF04452),
    liveSoft: Color(0xFFFFEEEE),
    ink: Color(0xFF191F28),
    inkSoft: Color(0xFF6B7684),
    inkMute: Color(0xFFB0B8C1),
    danger: Color(0xFFF04452),
  );

  static const Palette dark = Palette(
    brightness: Brightness.dark,
    bg: Color(0xFF101013),
    card: Color(0xFF1C1C21),
    card2: Color(0xFF2A2A31),
    line: Color(0xFF2E2E36),
    accent: Color(0xFF4C96F8),
    accentSoft: Color(0xFF1B2A42),
    gold: Color(0xFFFFA930),
    goldSoft: Color(0xFF3A2A12),
    ok: Color(0xFF2BCB86),
    okSoft: Color(0xFF12322A),
    live: Color(0xFFFF5C69),
    liveSoft: Color(0xFF3D1A1E),
    ink: Color(0xFFEDEDF0),
    inkSoft: Color(0xFF9E9EA8),
    inkMute: Color(0xFF62626C),
    danger: Color(0xFFFF5C69),
  );
}

/// 화면 어디서나 쓰는 색. 지금 모드(라이트/다크)에 맞는 값을 돌려주는 getter 라서
/// `const` 식 안에서는 쓸 수 없다. (모드가 바뀌면 앱이 화면 전체를 다시 그린다 — ThemeController)
class AppColors {
  AppColors._();

  static bool dark = false;

  static Palette get p => dark ? Palette.dark : Palette.light;

  static Color get bg => p.bg;
  static Color get card => p.card;
  static Color get card2 => p.card2;
  static Color get line => p.line;
  static Color get accent => p.accent;
  static Color get accentSoft => p.accentSoft;
  static Color get gold => p.gold;
  static Color get goldSoft => p.goldSoft;
  static Color get ok => p.ok;
  static Color get okSoft => p.okSoft;
  static Color get live => p.live;
  static Color get liveSoft => p.liveSoft;
  static Color get ink => p.ink;
  static Color get inkSoft => p.inkSoft;
  static Color get inkMute => p.inkMute;
  static Color get danger => p.danger;

  // 예전 "입체감" 스타일에서 쓰던 이름들. 지금 디자인은 평평하므로 그림자는 비어 있고
  // 그라데이션은 단색이다. (새 코드에서는 쓰지 말 것)
  static List<BoxShadow> get shadow => const [];
  static List<BoxShadow> get shadowSm => const [];
  static LinearGradient get cardGradient => LinearGradient(colors: [card, card]);
  static LinearGradient get accentGradient => LinearGradient(colors: [accent, accent]);
  static LinearGradient get goldGradient => LinearGradient(colors: [gold, gold]);
  static Color get highlight => Colors.transparent;
}

/// 글자 크기 단계. 화면에서 fontSize 를 직접 쓰기보다 이 값을 쓴다.
class AppType {
  AppType._();

  static const String family = 'Pretendard';

  static const double display = 28; // 큰 숫자 (포인트 잔액 등)
  static const double h1 = 22; // 화면 제목
  static const double h2 = 19; // 구역 제목, 다이얼로그 제목
  static const double title = 17; // 카드 제목
  static const double body = 15; // 본문
  static const double sub = 14; // 보조 본문
  static const double caption = 13; // 설명, 메타 정보
  static const double micro = 12; // 배지, 라벨
}

/// 간격 (4의 배수)
class Gap {
  Gap._();

  static const double xs = 4;
  static const double sm = 8;
  static const double md = 12;
  static const double lg = 16;
  static const double xl = 20;
  static const double xxl = 24;
  static const double xxxl = 32;

  /// 화면 좌우 기본 여백
  static const double page = 20;
}

/// 화면 모드: 기기 설정 따라가기(기본) / 라이트 / 다크. 선택은 기기에 저장한다.
class ThemeController {
  ThemeController._();

  static final ValueNotifier<ThemeMode> mode = ValueNotifier<ThemeMode>(ThemeMode.system);

  static void load() {
    final v = Store.themeMode;
    mode.value = v == 'light'
        ? ThemeMode.light
        : v == 'dark'
            ? ThemeMode.dark
            : ThemeMode.system;
  }

  static Future<void> set(ThemeMode m) async {
    mode.value = m;
    await Store.setThemeMode(m == ThemeMode.light ? 'light' : (m == ThemeMode.dark ? 'dark' : 'system'));
  }

  /// 지금 실제로 다크로 보여 줄지
  static bool resolveDark() {
    switch (mode.value) {
      case ThemeMode.light:
        return false;
      case ThemeMode.dark:
        return true;
      case ThemeMode.system:
        return WidgetsBinding.instance.platformDispatcher.platformBrightness == Brightness.dark;
    }
  }

  static String label(ThemeMode m) {
    switch (m) {
      case ThemeMode.light:
        return '라이트';
      case ThemeMode.dark:
        return '다크';
      case ThemeMode.system:
        return '기기 설정 따라가기';
    }
  }
}

/// 면(카드) 모서리
const double kRadius = 16;

/// 버튼·입력창 모서리
const double kControlRadius = 12;

/// 화면이 이 너비(dp) 이상이면 "넓은 화면" 배치(위쪽 메뉴 + 2열)를 쓴다.
const double kWideBreakpoint = 840;

/// 넓은 화면에서 내용을 가운데에 모아 두는 최대 너비
const double kMaxContentWidth = 1120;

TextTheme _textTheme(Palette p) {
  TextStyle s(double size, FontWeight w, {Color? color, double height = 1.4, double ls = -0.2}) => TextStyle(
        fontFamily: AppType.family,
        fontSize: size,
        fontWeight: w,
        height: height,
        letterSpacing: ls,
        color: color ?? p.ink,
      );
  return TextTheme(
    displayLarge: s(40, FontWeight.w700, height: 1.2, ls: -0.8),
    displayMedium: s(34, FontWeight.w700, height: 1.2, ls: -0.6),
    displaySmall: s(AppType.display, FontWeight.w700, height: 1.25, ls: -0.5),
    headlineLarge: s(26, FontWeight.w700, height: 1.3, ls: -0.5),
    headlineMedium: s(24, FontWeight.w700, height: 1.3, ls: -0.4),
    headlineSmall: s(AppType.h1, FontWeight.w700, height: 1.35, ls: -0.4),
    titleLarge: s(AppType.h2, FontWeight.w700, height: 1.35, ls: -0.3),
    titleMedium: s(AppType.title, FontWeight.w600, height: 1.4, ls: -0.3),
    titleSmall: s(AppType.body, FontWeight.w600),
    bodyLarge: s(16, FontWeight.w400, height: 1.5),
    bodyMedium: s(AppType.body, FontWeight.w400, height: 1.5),
    bodySmall: s(AppType.caption, FontWeight.w400, color: p.inkSoft, height: 1.45, ls: -0.1),
    labelLarge: s(AppType.body, FontWeight.w600),
    labelMedium: s(AppType.caption, FontWeight.w500, ls: -0.1),
    labelSmall: s(AppType.micro, FontWeight.w500, ls: 0),
  );
}

ThemeData buildAppTheme(Palette p) {
  final isDark = p.brightness == Brightness.dark;
  final scheme = ColorScheme.fromSeed(
    seedColor: p.accent,
    brightness: p.brightness,
  ).copyWith(
    primary: p.accent,
    onPrimary: Colors.white,
    primaryContainer: p.accentSoft,
    onPrimaryContainer: p.accent,
    secondary: p.ok,
    secondaryContainer: p.okSoft,
    tertiary: p.gold,
    tertiaryContainer: p.goldSoft,
    surface: p.bg,
    onSurface: p.ink,
    onSurfaceVariant: p.inkSoft,
    surfaceContainerLowest: p.card,
    surfaceContainerLow: p.card,
    surfaceContainer: p.card,
    surfaceContainerHigh: p.card,
    surfaceContainerHighest: p.card2,
    outline: p.line,
    outlineVariant: p.line,
    error: p.danger,
  );

  const radius = BorderRadius.all(Radius.circular(kRadius));
  const controlRadius = BorderRadius.all(Radius.circular(kControlRadius));

  OutlineInputBorder border(Color c, [double w = 1]) => OutlineInputBorder(
        borderRadius: controlRadius,
        borderSide: c == Colors.transparent ? BorderSide.none : BorderSide(color: c, width: w),
      );

  final text = _textTheme(p);
  final base = ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    fontFamily: AppType.family,
    splashFactory: InkSparkle.splashFactory,
  );

  const buttonText = TextStyle(fontFamily: AppType.family, fontSize: 16, fontWeight: FontWeight.w600, letterSpacing: -0.2);

  return base.copyWith(
    scaffoldBackgroundColor: p.bg,
    canvasColor: p.bg,
    dividerColor: p.line,
    splashColor: p.ink.withValues(alpha: 0.04),
    highlightColor: p.ink.withValues(alpha: 0.04),
    hoverColor: p.ink.withValues(alpha: 0.03),
    textTheme: text,
    primaryTextTheme: text,
    iconTheme: IconThemeData(color: p.inkSoft, size: 22),
    appBarTheme: AppBarTheme(
      backgroundColor: p.bg,
      foregroundColor: p.ink,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      iconTheme: IconThemeData(color: p.ink, size: 24),
      titleTextStyle: text.titleLarge,
    ),
    // 아래 몇 개는 기본 테마의 copyWith 로 만든다 (Flutter 버전에 따라 클래스 이름이 CardTheme/CardThemeData 로 달라서)
    cardTheme: base.cardTheme.copyWith(
      color: p.card,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      shadowColor: Colors.transparent,
      margin: const EdgeInsets.only(bottom: Gap.md),
      shape: const RoundedRectangleBorder(borderRadius: radius),
      clipBehavior: Clip.antiAlias,
    ),
    listTileTheme: ListTileThemeData(
      contentPadding: const EdgeInsets.symmetric(horizontal: Gap.page, vertical: 2),
      minVerticalPadding: 12,
      horizontalTitleGap: 14,
      iconColor: p.inkSoft,
      titleTextStyle: text.bodyLarge?.copyWith(fontWeight: FontWeight.w500, height: 1.35),
      subtitleTextStyle: text.bodySmall,
    ),
    dividerTheme: DividerThemeData(color: p.line, thickness: 1, space: 1),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: p.accent,
        foregroundColor: Colors.white,
        disabledBackgroundColor: p.card2,
        disabledForegroundColor: p.inkMute,
        elevation: 0,
        minimumSize: const Size(64, 52),
        padding: const EdgeInsets.symmetric(horizontal: 20),
        shape: const RoundedRectangleBorder(borderRadius: controlRadius),
        textStyle: buttonText,
      ),
    ),
    // 보조 버튼: 테두리 대신 회색 면
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: p.ink,
        backgroundColor: p.card2,
        disabledForegroundColor: p.inkMute,
        minimumSize: const Size(64, 52),
        padding: const EdgeInsets.symmetric(horizontal: 20),
        side: BorderSide.none,
        shape: const RoundedRectangleBorder(borderRadius: controlRadius),
        textStyle: buttonText,
      ),
    ),
    elevatedButtonTheme: ElevatedButtonThemeData(
      style: ElevatedButton.styleFrom(
        backgroundColor: p.accentSoft,
        foregroundColor: p.accent,
        elevation: 0,
        minimumSize: const Size(64, 52),
        shape: const RoundedRectangleBorder(borderRadius: controlRadius),
        textStyle: buttonText,
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        foregroundColor: p.accent,
        shape: const RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(10))),
        textStyle: buttonText.copyWith(fontSize: 15),
      ),
    ),
    iconButtonTheme: IconButtonThemeData(
      style: IconButton.styleFrom(foregroundColor: p.ink),
    ),
    floatingActionButtonTheme: FloatingActionButtonThemeData(
      backgroundColor: p.accent,
      foregroundColor: Colors.white,
      elevation: 0,
      focusElevation: 0,
      hoverElevation: 0,
      highlightElevation: 0,
      extendedTextStyle: buttonText,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(16))),
    ),
    inputDecorationTheme: base.inputDecorationTheme.copyWith(
      filled: true,
      fillColor: p.card2,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
      border: border(Colors.transparent),
      enabledBorder: border(Colors.transparent),
      disabledBorder: border(Colors.transparent),
      focusedBorder: border(p.accent, 1.5),
      errorBorder: border(p.danger, 1),
      focusedErrorBorder: border(p.danger, 1.5),
      labelStyle: TextStyle(color: p.inkSoft, fontWeight: FontWeight.w500),
      floatingLabelStyle: TextStyle(color: p.accent, fontWeight: FontWeight.w600),
      hintStyle: TextStyle(color: p.inkMute),
      helperStyle: TextStyle(color: p.inkSoft, fontSize: AppType.caption),
      errorStyle: TextStyle(color: p.danger, fontSize: AppType.caption),
      prefixIconColor: p.inkSoft,
      suffixIconColor: p.inkSoft,
    ),
    chipTheme: ChipThemeData(
      backgroundColor: p.card,
      selectedColor: p.ink,
      disabledColor: p.card2,
      side: WidgetStateBorderSide.resolveWith(
        (s) => s.contains(WidgetState.selected) ? BorderSide.none : BorderSide(color: p.line),
      ),
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(999))),
      labelStyle: TextStyle(
        fontFamily: AppType.family,
        fontSize: AppType.sub,
        fontWeight: FontWeight.w600,
        color: WidgetStateColor.resolveWith((s) => s.contains(WidgetState.selected) ? (isDark ? p.bg : Colors.white) : p.ink),
      ),
      secondaryLabelStyle: TextStyle(color: isDark ? p.bg : Colors.white, fontWeight: FontWeight.w600),
      checkmarkColor: isDark ? p.bg : Colors.white,
      showCheckmark: false,
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: p.card,
      surfaceTintColor: Colors.transparent,
      shadowColor: Colors.transparent,
      elevation: 0,
      height: 64,
      indicatorColor: Colors.transparent,
      overlayColor: WidgetStateProperty.all(Colors.transparent),
      labelBehavior: NavigationDestinationLabelBehavior.alwaysShow,
      labelTextStyle: WidgetStateProperty.resolveWith(
        (states) => TextStyle(
          fontFamily: AppType.family,
          fontSize: 11,
          fontWeight: states.contains(WidgetState.selected) ? FontWeight.w600 : FontWeight.w500,
          color: states.contains(WidgetState.selected) ? p.ink : p.inkMute,
        ),
      ),
      iconTheme: WidgetStateProperty.resolveWith(
        (states) => IconThemeData(size: 24, color: states.contains(WidgetState.selected) ? p.ink : p.inkMute),
      ),
    ),
    dialogTheme: base.dialogTheme.copyWith(
      backgroundColor: p.card,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(24))),
      titleTextStyle: text.titleLarge,
      contentTextStyle: text.bodyMedium?.copyWith(color: p.inkSoft),
      actionsPadding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
    ),
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: p.card,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      modalElevation: 0,
      showDragHandle: true,
      dragHandleColor: p.line,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
    ),
    popupMenuTheme: PopupMenuThemeData(
      color: p.card,
      surfaceTintColor: Colors.transparent,
      elevation: 4,
      shadowColor: Colors.black.withValues(alpha: isDark ? 0.5 : 0.12),
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(14))),
      textStyle: text.bodyMedium,
    ),
    menuTheme: MenuThemeData(
      style: MenuStyle(
        backgroundColor: WidgetStatePropertyAll(p.card),
        surfaceTintColor: const WidgetStatePropertyAll(Colors.transparent),
        shape: const WidgetStatePropertyAll(RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(14)))),
      ),
    ),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      elevation: 0,
      backgroundColor: isDark ? p.card2 : const Color(0xF0333D4B),
      contentTextStyle: const TextStyle(fontFamily: AppType.family, color: Colors.white, fontSize: AppType.sub, fontWeight: FontWeight.w500),
      actionTextColor: isDark ? p.accent : const Color(0xFF90C2FF),
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(14))),
    ),
    segmentedButtonTheme: SegmentedButtonThemeData(
      style: SegmentedButton.styleFrom(
        backgroundColor: p.card2,
        foregroundColor: p.inkSoft,
        selectedBackgroundColor: p.card,
        selectedForegroundColor: p.ink,
        side: BorderSide(color: p.card2, width: 3),
        shape: const RoundedRectangleBorder(borderRadius: controlRadius),
        textStyle: const TextStyle(fontFamily: AppType.family, fontWeight: FontWeight.w600, fontSize: AppType.sub),
      ).copyWith(
        iconColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? p.ink : p.inkSoft),
      ),
    ),
    progressIndicatorTheme: ProgressIndicatorThemeData(
      color: p.accent,
      linearTrackColor: p.card2,
      circularTrackColor: Colors.transparent,
    ),
    switchTheme: SwitchThemeData(
      thumbColor: const WidgetStatePropertyAll(Colors.white),
      trackColor: WidgetStateProperty.resolveWith(
        (s) => s.contains(WidgetState.selected) ? p.accent : (isDark ? p.card2 : const Color(0xFFD1D6DB)),
      ),
      trackOutlineColor: const WidgetStatePropertyAll(Colors.transparent),
      thumbIcon: const WidgetStatePropertyAll(null),
    ),
    checkboxTheme: CheckboxThemeData(
      fillColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? p.accent : Colors.transparent),
      checkColor: const WidgetStatePropertyAll(Colors.white),
      side: BorderSide(color: p.inkMute, width: 1.5),
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(6))),
    ),
    radioTheme: RadioThemeData(
      fillColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? p.accent : p.inkMute),
    ),
    tabBarTheme: base.tabBarTheme.copyWith(
      labelColor: p.ink,
      unselectedLabelColor: p.inkMute,
      indicatorColor: p.ink,
      indicatorSize: TabBarIndicatorSize.label,
      dividerColor: p.line,
      labelStyle: const TextStyle(fontFamily: AppType.family, fontSize: AppType.body, fontWeight: FontWeight.w600),
      unselectedLabelStyle: const TextStyle(fontFamily: AppType.family, fontSize: AppType.body, fontWeight: FontWeight.w500),
      overlayColor: const WidgetStatePropertyAll(Colors.transparent),
    ),
    tooltipTheme: TooltipThemeData(
      decoration: BoxDecoration(color: isDark ? p.card2 : const Color(0xFF333D4B), borderRadius: BorderRadius.circular(8)),
      textStyle: const TextStyle(fontFamily: AppType.family, color: Colors.white, fontSize: AppType.micro),
    ),
    badgeTheme: BadgeThemeData(
      backgroundColor: p.live,
      textColor: Colors.white,
      textStyle: const TextStyle(fontFamily: AppType.family, fontSize: 10, fontWeight: FontWeight.w700),
    ),
  );
}
