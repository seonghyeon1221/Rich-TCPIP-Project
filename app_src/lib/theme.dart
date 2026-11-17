import 'package:flutter/material.dart';

/// 리치 앱의 색 팔레트: 따뜻하고 친근한 "이웃" 느낌 (크림 배경 + 코랄 포인트)
class AppColors {
  AppColors._();

  static const Color cream = Color(0xFFFFF8F0); // 화면 배경
  static const Color card = Color(0xFFFFFFFF); // 카드 배경
  static const Color line = Color(0xFFF1E4D4); // 카드 테두리/구분선
  static const Color coral = Color(0xFFDB5A2E); // 메인 포인트
  static const Color coralSoft = Color(0xFFFFE6D9); // 포인트의 연한 배경
  static const Color honey = Color(0xFFF2B33D); // 포인트(P)/프리미엄
  static const Color honeySoft = Color(0xFFFFF1CF);
  static const Color sage = Color(0xFF4F8A5B); // 완료/성공
  static const Color sageSoft = Color(0xFFE3F1E5);
  static const Color ink = Color(0xFF3A2E27); // 본문 글자
  static const Color inkSoft = Color(0xFF8A7A6C); // 보조 글자
  static const Color danger = Color(0xFFC8412F);
}

const double kRadius = 20;

ThemeData buildAppTheme() {
  final scheme = ColorScheme.fromSeed(
    seedColor: AppColors.coral,
    brightness: Brightness.light,
  ).copyWith(
    primary: AppColors.coral,
    onPrimary: Colors.white,
    primaryContainer: AppColors.coralSoft,
    onPrimaryContainer: const Color(0xFF7A2A10),
    secondary: AppColors.sage,
    secondaryContainer: AppColors.sageSoft,
    tertiary: AppColors.honey,
    tertiaryContainer: AppColors.honeySoft,
    surface: AppColors.cream,
    onSurface: AppColors.ink,
    onSurfaceVariant: AppColors.inkSoft,
    outline: AppColors.line,
    outlineVariant: AppColors.line,
    error: AppColors.danger,
  );

  const radius = BorderRadius.all(Radius.circular(kRadius));
  const fieldRadius = BorderRadius.all(Radius.circular(14));

  OutlineInputBorder border(Color c, [double w = 1]) =>
      OutlineInputBorder(borderRadius: fieldRadius, borderSide: BorderSide(color: c, width: w));

  final base = ThemeData(useMaterial3: true, colorScheme: scheme);

  return base.copyWith(
    scaffoldBackgroundColor: AppColors.cream,
    canvasColor: AppColors.cream,
    dividerColor: AppColors.line,
    textTheme: base.textTheme.apply(bodyColor: AppColors.ink, displayColor: AppColors.ink),
    appBarTheme: const AppBarTheme(
      backgroundColor: AppColors.cream,
      foregroundColor: AppColors.ink,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: TextStyle(color: AppColors.ink, fontSize: 20, fontWeight: FontWeight.w800),
    ),
    // 아래 4개는 기본 테마의 copyWith 로 만든다 (Flutter 버전에 따라 클래스 이름이 CardTheme/CardThemeData 로 달라서)
    cardTheme: base.cardTheme.copyWith(
      color: AppColors.card,
      elevation: 0,
      margin: const EdgeInsets.only(bottom: 12),
      shape: const RoundedRectangleBorder(borderRadius: radius, side: BorderSide(color: AppColors.line)),
    ),
    listTileTheme: const ListTileThemeData(
      contentPadding: EdgeInsets.symmetric(horizontal: 16, vertical: 4),
      iconColor: AppColors.coral,
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: AppColors.coral,
        foregroundColor: Colors.white,
        minimumSize: const Size(64, 52),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: AppColors.coral,
        minimumSize: const Size(64, 52),
        side: const BorderSide(color: AppColors.coral, width: 1.4),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        foregroundColor: AppColors.coral,
        textStyle: const TextStyle(fontWeight: FontWeight.w700),
      ),
    ),
    floatingActionButtonTheme: FloatingActionButtonThemeData(
      backgroundColor: AppColors.coral,
      foregroundColor: Colors.white,
      elevation: 2,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
    ),
    inputDecorationTheme: base.inputDecorationTheme.copyWith(
      filled: true,
      fillColor: Colors.white,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      border: border(AppColors.line),
      enabledBorder: border(AppColors.line),
      focusedBorder: border(AppColors.coral, 1.6),
      errorBorder: border(AppColors.danger),
      focusedErrorBorder: border(AppColors.danger, 1.6),
      labelStyle: const TextStyle(color: AppColors.inkSoft),
    ),
    chipTheme: ChipThemeData(
      backgroundColor: Colors.white,
      selectedColor: AppColors.coralSoft,
      side: const BorderSide(color: AppColors.line),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
      labelStyle: const TextStyle(color: AppColors.ink, fontWeight: FontWeight.w600),
      secondaryLabelStyle: const TextStyle(color: AppColors.coral, fontWeight: FontWeight.w700),
      checkmarkColor: AppColors.coral,
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: Colors.white,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      height: 68,
      indicatorColor: AppColors.coralSoft,
      labelTextStyle: WidgetStateProperty.resolveWith(
        (states) => TextStyle(
          fontSize: 12,
          fontWeight: states.contains(WidgetState.selected) ? FontWeight.w800 : FontWeight.w500,
          color: states.contains(WidgetState.selected) ? AppColors.coral : AppColors.inkSoft,
        ),
      ),
      iconTheme: WidgetStateProperty.resolveWith(
        (states) => IconThemeData(color: states.contains(WidgetState.selected) ? AppColors.coral : AppColors.inkSoft),
      ),
    ),
    dialogTheme: base.dialogTheme.copyWith(
      backgroundColor: Colors.white,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
      titleTextStyle: const TextStyle(color: AppColors.ink, fontSize: 19, fontWeight: FontWeight.w800),
    ),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: AppColors.ink,
      contentTextStyle: const TextStyle(color: Colors.white, fontSize: 14),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
    ),
    segmentedButtonTheme: SegmentedButtonThemeData(
      style: SegmentedButton.styleFrom(
        selectedBackgroundColor: AppColors.coralSoft,
        selectedForegroundColor: AppColors.coral,
        side: const BorderSide(color: AppColors.line),
      ),
    ),
    progressIndicatorTheme: const ProgressIndicatorThemeData(color: AppColors.coral),
    switchTheme: SwitchThemeData(
      thumbColor: WidgetStateProperty.resolveWith(
        (s) => s.contains(WidgetState.selected) ? Colors.white : AppColors.inkSoft,
      ),
      trackColor: WidgetStateProperty.resolveWith(
        (s) => s.contains(WidgetState.selected) ? AppColors.coral : AppColors.line,
      ),
    ),
    tabBarTheme: base.tabBarTheme.copyWith(
      labelColor: AppColors.coral,
      unselectedLabelColor: AppColors.inkSoft,
      indicatorColor: AppColors.coral,
      dividerColor: AppColors.line,
      labelStyle: const TextStyle(fontWeight: FontWeight.w800),
    ),
    badgeTheme: const BadgeThemeData(backgroundColor: AppColors.coral, textColor: Colors.white),
  );
}
