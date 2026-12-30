import 'services/media_checkout_return.dart';
import 'screens/private_avatar_screen.dart' show startPrivateHomeReload;

import 'package:flutter/material.dart';
import 'package:country_picker/country_picker.dart' show CountryLocalizations;
import 'widgets/campaign_entry.dart';
import 'widgets/app_drawer.dart';
import 'widgets/avatar_embed.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:provider/provider.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'firebase_options_dev.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'config/public_client_settings.dart';
import 'auth_gate.dart';
import 'widgets/password_gate.dart';
import 'widgets/account_session_view.dart';
import 'widgets/media/gallery_video_poster.dart';
import 'widgets/deferred_route.dart';
import 'widgets/playlist_route.dart';
import 'widgets/responsive_content_wrapper.dart';
import 'screens/auth_screen.dart';
import 'services/video_stream_service.dart';
import 'services/auth_service.dart';
import 'services/embed_session.dart';
import 'services/avatar_section_session.dart';
import 'services/language_service.dart';
import 'services/localization_service.dart';
import 'web/web_helpers.dart' as web;
import 'screens/avatar_upload_memories_screen.dart';
import 'screens/avatar_access_management.dart' deferred as community;
import 'screens/avatar_details_screen.dart' deferred as details;
import 'screens/deferred_avatar_chat.dart';
import 'screens/favorites_screen.dart' show FavoriteAvatarReturn;
import 'screens/media_gallery_screen.dart' deferred as gallery;
import 'screens/playlist_list_screen.dart' deferred as playlists;
import 'screens/playlist_scheduler_screen.dart' deferred as scheduler;
import 'screens/playlist_timeline_screen.dart' deferred as timeline;
import 'screens/bol_screen.dart';
import 'screens/avatar_review_facts_screen.dart';
import 'screens/credits_shop_screen.dart' deferred as credits;
import 'screens/payment_overview_screen.dart';
import 'screens/subscription_screen.dart';
import 'screens/seller_sales_screen.dart' deferred as sales;
import 'screens/payment_methods_screen.dart' deferred as payment_methods;
import 'screens/home_navigation_screen.dart';
import 'screens/explore_screen.dart';
import 'services/public_avatar_service.dart';
import 'widgets/guest_avatar_discovery.dart';
import 'screens/user_profile_public_screen.dart';
import 'screens/user_profile_screen.dart';
import 'screens/public_avatar_entry_screen.dart';
import 'models/playlist_models.dart';
import 'models/avatar_data.dart';
import 'widgets/legal/privacy.dart';
import 'widgets/legal/terms.dart';
import 'widgets/legal/imprint.dart';
import 'widgets/legal/contract_links.dart';
import 'package:url_launcher/url_launcher.dart';
import 'screens/firebase_test_screen.dart';
import 'screens/avatar_creation_screen.dart';
import 'screens/language_screen.dart';
import 'theme/app_theme.dart';
import 'package:flutter/foundation.dart' show kIsWeb, TargetPlatform;
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';

/// Deaktiviert jegliche Page-Transitions (kein Slide/Fade) für Navigator-Routen - das ist gut ok sehr gut!!
class NoAnimationPageTransitionsBuilder extends PageTransitionsBuilder {
  const NoAnimationPageTransitionsBuilder();

  @override
  Widget buildTransitions<T>(
    PageRoute<T> route,
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) {
    return child;
  }
}

Future<void> bootstrapHauauApp({
  required FirebaseOptions firebaseOptions,
}) async {
  WidgetsFlutterBinding.ensureInitialized();
  final embedded = HauauApp._initialEmbedId != null;
  final detailsEntry =
      kIsWeb && Uri.base.fragment.split('?').first == '/avatar-details';
  final favoritesEntry =
      kIsWeb && Uri.base.fragment.split('?').first == '/favorites';
  final localization = favoritesEntry ? LocalizationService() : null;
  final languageReady = localization?.useLanguageCode(
    HauauApp._favoriteStartLanguage(),
  );
  if (kIsWeb && !embedded) {
    final uri = Uri.tryParse(Uri.base.fragment);
    if (uri != null) {
      final page =
          PlaylistPage.match(uri.pathSegments) ??
          (_legacyPlaylists.containsKey(uri.path) ? PlaylistPage.list : null);
      (page == null ? _deferredRoutes[uri.path] : _playlistViews[page])
          ?.preload();
    }
  }
  // Hinweis: Keyboard-Assertion ist ein Flutter-Desktop-Issue; kein App-Code-Fix nötig

  dotenv.loadFromString(mergeWith: publicClientSettings, isOptional: true);

  // Orientierung global auf Portrait fixieren (immer "Mobile View")
  await SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp]);

  // Firebase immer initialisieren (nur wenn noch nicht initialisiert)
  try {
    await Firebase.initializeApp(options: firebaseOptions);
  } on FirebaseException catch (error) {
    if (error.code != 'duplicate-app') rethrow;
  }
  final native = Firebase.app().options;
  if (native.projectId != firebaseOptions.projectId ||
      native.appId != firebaseOptions.appId) {
    throw StateError(
      'Firebase build configuration does not match the Dart entry point',
    );
  }
  await EmbedSession.initialize(firebaseOptions);
  if (kIsWeb && !embedded) {
    web.recordStartupFirebaseApp();
    if (web.hasHomeDiskHint) startPrivateHomeReload();
  }

  // Firestore: Offline-Persistenz deaktivieren, um LevelDB-LOCKs zu vermeiden (z.B. bei parallel laufenden Instanzen)
  try {
    EmbedSession.firestore.settings = const Settings(persistenceEnabled: false);
  } catch (_) {
    // still starten – falls Settings bereits gesetzt wurden
  }

  if (kIsWeb && !embedded && FirebaseAuth.instance.currentUser != null) {
    final initial = Uri.tryParse(Uri.base.fragment);
    if (initial != null && _isOwnerSection(initial)) {
      final id = PlaylistPage.match(initial.pathSegments) != null
          ? initial.pathSegments[1]
          : _legacyPlaylists.containsKey(initial.path)
          ? web.getSessionStorage('last_playlist_avatar')
          : initial.queryParameters['avatarId'];
      if (id != null && id.isNotEmpty && !id.contains('/')) {
        final visit = AvatarSectionSession.forCurrentOwner(id);
        if (initial.path == '/avatar-details' &&
            visit != null &&
            visit.profileMediaTab == 'videos') {
          // The editor already owns the visual handoff. Poster preparation
          // must never hold back Flutter's first frame.
          GalleryVideoPoster.prepareProfile(visit).ignore();
        }
      }
    }
  }
  // Web uses Firebase Auth's popup directly. Only native login uses this SDK.
  if (!kIsWeb) await GoogleSignIn.instance.initialize();

  // Firebase Auth Sprache auf Gerätesprache setzen
  if (!embedded) {
    final authLanguage = FirebaseAuth.instance.setLanguageCode(null);
    if (detailsEntry) {
      // The device language is independent of mounting the owner editor.
      authLanguage.ignore();
    } else {
      await authLanguage;
    }
  }

  // Debug: Base-URL ausgeben immer
  // debugPrint('BASE=${EnvService.memoryApiBaseUrl()}');

  // Engineering-Anker nur im Debug registrieren (kein Boot-Log)
  // Engineering-Logs vollständig entfernt

  if (languageReady != null) await languageReady;
  runApp(HauauApp(startupLocalization: localization));
}

Future<void> main() async {
  // Default-Einstieg nutzt DEV-Konfiguration; für Prod bitte `main_prod.dart` verwenden.
  await bootstrapHauauApp(
    firebaseOptions: DefaultFirebaseOptions.currentPlatform,
  );
}

final _deferredRoutes = <String, DeferredRoute>{
  for (final section in ['members', 'reports'])
    '/avatar-$section': DeferredRoute(community.loadLibrary, (context) {
      final args = ModalRoute.of(context)!.settings.arguments as Map?;
      final id = args?['avatarId'] as String?;
      if (id == null || id.isEmpty) {
        return const Scaffold(body: Center(child: Icon(Icons.lock_outline)));
      }
      return AccountSessionView(
        ownerAvatarId: id,
        onBack: HomeNavigationScreenState.returnToAvatars,
        child: community.AvatarAccessManagement(
          id: id,
          members: section == 'members',
          onBack: HomeNavigationScreenState.returnToAvatars,
        ),
      );
    }),
  '/avatar-details': DeferredRoute(
    details.loadLibrary,
    (_) => details.AvatarDetailsScreen(),
  ),
  '/credits-shop': DeferredRoute(
    credits.loadLibrary,
    (_) => credits.CreditsShopScreen(),
  ),
  '/seller-sales': DeferredRoute(
    sales.loadLibrary,
    (_) => sales.SellerSalesScreen(),
  ),
  '/payment-methods': DeferredRoute(
    payment_methods.loadLibrary,
    (_) => payment_methods.PaymentMethodsScreen(),
  ),
  '/media-gallery': DeferredRoute(gallery.loadLibrary, (context) {
    final args = ModalRoute.of(context)!.settings.arguments as Map?;
    return gallery.MediaGalleryScreen(
      avatarId: args?['avatarId'] as String? ?? '',
      fromScreen: args?['fromScreen'] as String?,
    );
  }),
};

const _legacyPlaylists = {
  '/playlist-list': PlaylistPage.list,
  '/playlist-edit': PlaylistPage.scheduler,
  '/playlist-timeline': PlaylistPage.timeline,
};

final _ownerSections = <String, WidgetBuilder>{
  for (final route in ['/avatar-members', '/avatar-reports'])
    route: _deferredRoutes[route]!.build,
  '/media-gallery': _deferredRoutes['/media-gallery']!.build,
  '/avatar-details': _deferredRoutes['/avatar-details']!.build,
  '/bol': (context) {
    final args = ModalRoute.of(context)!.settings.arguments as Map?;
    final id =
        args?['avatarId'] as String? ??
        web.getSessionStorage('last_bol_avatar') ??
        '';
    return AccountSessionView(
      ownerAvatarId: id,
      onBack: HomeNavigationScreenState.returnToAvatars,
      child: BolScreen(avatarId: id),
    );
  },
  '/avatar-review-facts': (context) {
    final args = ModalRoute.of(context)!.settings.arguments as Map?;
    final id = args?['avatarId'] as String? ?? '';
    if (id.isEmpty) {
      return const PasswordGate(child: HomeNavigationScreen(initialIndex: 1));
    }
    return AccountSessionView(
      ownerAvatarId: id,
      onBack: HomeNavigationScreenState.returnToAvatars,
      child: AvatarReviewFactsScreen(avatarId: id),
    );
  },
};

bool _isOwnerSection(Uri location) =>
    _ownerSections.containsKey(location.path) ||
    _legacyPlaylists.containsKey(location.path) ||
    PlaylistPage.match(location.pathSegments) != null;

final _playlistViews = {
  PlaylistPage.list: DeferredRoute(playlists.loadLibrary, (context) {
    final settings = ModalRoute.of(context)!.settings;
    final args = settings.arguments;
    return playlists.PlaylistListScreen(
      avatarId: _playlistAvatar(settings),
      fromScreen: args is Map ? args['fromScreen'] as String? : null,
    );
  }),
  PlaylistPage.scheduler: DeferredRoute(
    scheduler.loadLibrary,
    (context) => _selectedPlaylist(
      context,
      (p) => scheduler.PlaylistSchedulerScreen(playlist: p),
    ),
  ),
  PlaylistPage.timeline: DeferredRoute(
    timeline.loadLibrary,
    (context) => _selectedPlaylist(
      context,
      (p) => timeline.PlaylistTimelineScreen(playlist: p),
    ),
  ),
};

String _playlistAvatar(RouteSettings settings) {
  final path = Uri.parse(settings.name!).pathSegments;
  if (PlaylistPage.match(path) != null) return path[1];
  final args = settings.arguments;
  return switch (args) {
    Playlist p => p.avatarId,
    {'avatarId': String id} when id.isNotEmpty => id,
    _ => web.getSessionStorage('last_playlist_avatar') ?? '',
  };
}

Widget _playlistPage(BuildContext context, PlaylistPage page) {
  final settings = ModalRoute.of(context)!.settings;
  final avatarId = _playlistAvatar(settings);
  if (avatarId.isEmpty || avatarId.contains('/')) {
    return const PasswordGate(child: HomeNavigationScreen(initialIndex: 1));
  }
  // Old URLs only identified the screen. Offer the avatar's playlists
  // when the original in-memory selection is gone.
  if (settings.arguments is! Playlist &&
      PlaylistPage.match(Uri.parse(settings.name!).pathSegments) == null) {
    page = PlaylistPage.list;
  }
  final args = settings.arguments;
  final fromAvatars = args is! Map || args['fromScreen'] == 'avatar-list';
  return PlaylistRouteBody(
    avatarId: avatarId,
    onBack: page == PlaylistPage.list && fromAvatars
        ? HomeNavigationScreenState.returnToAvatars
        : null,
    child: _playlistViews[page]!.build(context),
  );
}

Widget _selectedPlaylist(
  BuildContext context,
  Widget Function(Playlist) builder,
) {
  final settings = ModalRoute.of(context)!.settings;
  final path = Uri.parse(settings.name!).pathSegments;
  final args = settings.arguments;
  if (args is Playlist &&
      (path.length == 1 || (args.avatarId == path[1] && args.id == path[3]))) {
    return builder(args);
  }
  return RestoredPlaylist(
    avatarId: path[1],
    playlistId: path[3],
    builder: builder,
  );
}

// The app shares one selectable region. Never transfer its selection to the
// next route or let copied text include the previous page after navigation.
class _PageSelection extends NavigatorObserver {
  final key = GlobalKey<SelectionAreaState>();

  @override
  void didChangeTop(Route<dynamic> topRoute, Route<dynamic>? previousTopRoute) {
    if (previousTopRoute == null) return;
    key.currentState?.selectableRegion.clearSelection();
  }
}

class HauauApp extends StatelessWidget {
  static final _selection = _PageSelection();
  const HauauApp({super.key, this.startupLocalization});
  final LocalizationService? startupLocalization;
  // Keep the frame bound to its launch avatar when a child route opens.
  static final _initialEmbedId = EmbedSession.avatarId;
  static final _signInTarget = kIsWeb ? avatarSignInTarget(Uri.base) : null;

  static const _supportedLocales = <Locale>[
    Locale('en'),
    Locale('de'),
    Locale('es'),
    Locale('fr'),
    Locale('it'),
    Locale('pt'),
    Locale('ro'),
    Locale('ru'),
    Locale('sv'),
    Locale('pl'),
    Locale('cs'),
    Locale('da'),
    Locale('fi'),
    Locale('nl'),
    Locale('no'),
    Locale('hu'),
    Locale('el'),
    Locale('he'),
    Locale('ar'),
    Locale('fa'),
    Locale('hi'),
    Locale('bn'),
    Locale('id'),
    Locale('ms'),
    Locale('te'),
    Locale('th'),
    Locale('tr'),
    Locale('uk'),
    Locale('vi'),
    Locale('ja'),
    Locale('ko'),
    Locale('pa'),
    Locale('mr'),
    Locale('tl'),
    Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hans'),
    Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hant'),
  ];

  static String get _deviceLanguage => basicLocaleListResolution(
    WidgetsBinding.instance.platformDispatcher.locales,
    _supportedLocales,
  ).toLanguageTag();

  static String _favoriteStartLanguage() {
    final previous = web.getSessionStorage('hauau.avatarListLocale');
    return previous != null &&
            _supportedLocales.any(
              (locale) => locale.toLanguageTag() == previous,
            )
        ? previous
        : _deviceLanguage;
  }

  @override
  Widget build(BuildContext context) {
    final landingSignIn = kIsWeb && Uri.base.path == '/landing-sign-in.html';
    final language = landingSignIn ? Uri.base.queryParameters['lang'] : null;
    final initialCode =
        _supportedLocales.any((locale) => locale.toLanguageTag() == language)
        ? language!
        : _deviceLanguage;
    final Widget app = Consumer<LanguageService>(
      builder: (context, langSvc, _) {
        Locale? forced;
        final lc = landingSignIn ? initialCode : langSvc.languageCode;
        if (lc != null && lc.isNotEmpty) {
          if (lc == 'zh-Hans') {
            forced = const Locale.fromSubtags(
              languageCode: 'zh',
              scriptCode: 'Hans',
            );
          } else if (lc == 'zh-Hant') {
            forced = const Locale.fromSubtags(
              languageCode: 'zh',
              scriptCode: 'Hant',
            );
          } else if (lc.length == 2) {
            forced = Locale(lc);
          }
        }
        // LocalizationService mit der aktuell gewählten Sprache synchronisieren
        final locSvc = context.read<LocalizationService>();
        final desiredCode = lc ?? initialCode;
        if (langSvc.isReady && locSvc.requestedCode != desiredCode) {
          // außerhalb des Builds ausführen
          Future.microtask(() => locSvc.useLanguageCode(desiredCode));
        }
        return MaterialApp(
          title: 'hauau - HOW•ARE•U',
          navigatorObservers: [_selection],
          localizationsDelegates: const [
            CountryLocalizations.delegate,
            GlobalMaterialLocalizations.delegate,
            GlobalWidgetsLocalizations.delegate,
            GlobalCupertinoLocalizations.delegate,
          ],
          supportedLocales: _supportedLocales,
          locale: forced,
          theme: ThemeData(
            useMaterial3: true,
            colorScheme: const ColorScheme.dark(
              primary: AppColors.black,
              onPrimary: Colors.white,
              secondary: AppColors.black,
              onSecondary: Colors.white,
              surface: AppColors.darkSurface,
              onSurface: Colors.white,
            ),
            scaffoldBackgroundColor: AppColors.black,
            canvasColor: AppColors.black,
            textSelectionTheme: const TextSelectionThemeData(
              cursorColor: AppColors.magenta,
              selectionHandleColor: AppColors.magenta,
              // Keep both light and dark input text legible when selected.
              selectionColor: Color(0xAA518FE0),
            ),
            appBarTheme: const AppBarTheme(
              centerTitle: true,
              elevation: 0,
              backgroundColor: Color(0xFF000000),
              foregroundColor: Colors.white,
            ),
            pageTransitionsTheme: const PageTransitionsTheme(
              builders: {
                TargetPlatform.android: NoAnimationPageTransitionsBuilder(),
                TargetPlatform.iOS: NoAnimationPageTransitionsBuilder(),
                TargetPlatform.macOS: NoAnimationPageTransitionsBuilder(),
                TargetPlatform.linux: NoAnimationPageTransitionsBuilder(),
                TargetPlatform.windows: NoAnimationPageTransitionsBuilder(),
                TargetPlatform.fuchsia: NoAnimationPageTransitionsBuilder(),
              },
            ),
            extensions: <ThemeExtension<dynamic>>[AppGradients.defaultDark()],
            fontFamily: 'Plus Jakarta Sans',
            textTheme: const TextTheme(
              headlineLarge: TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.w800,
                letterSpacing: -0.5,
                fontSize: 40,
              ),
              headlineMedium: TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.w700,
                letterSpacing: -0.2,
                fontSize: 30,
              ),
              headlineSmall: TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.w700,
                fontSize: 22,
              ),
              titleLarge: TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.w700,
                fontSize: 20,
              ),
              titleMedium: TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.w600,
                fontSize: 16,
              ),
              bodyLarge: TextStyle(
                color: Color(0xFFEAEAEA),
                height: 1.4,
                fontSize: 16,
              ),
              bodyMedium: TextStyle(
                color: Color(0xFFCCCCCC),
                height: 1.4,
                fontSize: 14,
              ),
              labelLarge: TextStyle(
                color: Colors.black,
                fontWeight: FontWeight.w700,
              ),
            ),
            elevatedButtonTheme: ElevatedButtonThemeData(
              style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.magenta,
                foregroundColor: Colors.white,
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 14,
                ),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
                elevation: 0,
                textStyle: const TextStyle(fontWeight: FontWeight.w700),
              ),
            ),
            outlinedButtonTheme: OutlinedButtonThemeData(
              style: OutlinedButton.styleFrom(
                foregroundColor: AppColors.magenta,
                side: const BorderSide(color: AppColors.magenta, width: 1.5),
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 14,
                ),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
              ),
            ),
            textButtonTheme: TextButtonThemeData(
              style: TextButton.styleFrom(
                foregroundColor: AppColors.magenta,
                textStyle: const TextStyle(fontWeight: FontWeight.w600),
              ),
            ),
            floatingActionButtonTheme: const FloatingActionButtonThemeData(
              backgroundColor: AppColors.magenta,
              foregroundColor: Colors.white,
            ),
            chipTheme: const ChipThemeData(
              backgroundColor: Color(0x14FF2EC8),
              selectedColor: AppColors.magenta,
              labelStyle: TextStyle(color: Colors.white),
              secondaryLabelStyle: TextStyle(color: Colors.white),
              side: BorderSide(color: AppColors.magenta),
              shape: StadiumBorder(),
            ),
            switchTheme: const SwitchThemeData(
              thumbColor: WidgetStatePropertyAll(AppColors.magenta),
              trackColor: WidgetStatePropertyAll(Color(0x33FF2EC8)),
            ),
            sliderTheme: const SliderThemeData(
              activeTrackColor: AppColors.magenta,
              inactiveTrackColor: Color(0x33FF2EC8),
              thumbColor: AppColors.magenta,
              overlayColor: Color(0x22FF2EC8),
            ),
            iconButtonTheme: IconButtonThemeData(
              style: IconButton.styleFrom(foregroundColor: AppColors.magenta),
            ),
            inputDecorationTheme: InputDecorationTheme(
              filled: true,
              fillColor: const Color(0x00000020), // dezentes BLACK-Overlay
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: Colors.white24),
              ),
              focusedBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(
                  color: Color(0xFF00FF94),
                  width: 2,
                ),
              ),
              hintStyle: const TextStyle(color: Colors.white54),
              labelStyle: const TextStyle(color: Colors.white70),
            ),
            snackBarTheme: const SnackBarThemeData(
              backgroundColor: Color(0xFF0A0A0A),
              contentTextStyle: TextStyle(color: Colors.white),
              behavior: SnackBarBehavior.floating,
            ),
            dialogTheme: DialogThemeData(
              backgroundColor: const Color(0xFF1A1A1A),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
                side: const BorderSide(color: AppColors.magenta, width: 3),
              ),
              elevation: 8,
              shadowColor: AppColors.magenta.withValues(alpha: 0.5),
            ),
            popupMenuTheme: PopupMenuThemeData(
              color: const Color(0xFF1A1A1A),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(8),
                side: const BorderSide(color: AppColors.magenta, width: 2),
              ),
              elevation: 8,
              shadowColor: AppColors.magenta.withValues(alpha: 0.5),
            ),
          ),
          builder: (context, child) {
            if (_initialEmbedId case final id?) {
              child = _AvatarEmbedGuard(
                avatarId: id,
                child: child ?? const SizedBox(),
              );
            }
            return ResponsiveContentWrapper(
              child: Overlay.wrap(
                child: SelectionArea(
                  key: _selection.key,
                  child: child ?? const SizedBox(),
                ),
              ),
            );
          },
          home: _initialEmbedId != null
              ? null
              : landingSignIn
              ? context.watch<LocalizationService>().canDisplay(desiredCode)
                    ? const PasswordGate(
                        child: Scaffold(
                          body: AuthScreen(
                            fromFeed: true,
                            showForm: true,
                            onClose: web.closeLandingSignIn,
                          ),
                        ),
                      )
                    : const ColoredBox(color: Colors.black)
              : kIsWeb && Uri.base.path == '/owner-menu.html'
              ? StreamBuilder<User?>(
                  stream: FirebaseAuth.instance.authStateChanges(),
                  initialData: FirebaseAuth.instance.currentUser,
                  builder: (context, account) =>
                      account.data == null ||
                          !context.watch<LocalizationService>().canDisplay(
                            desiredCode,
                          )
                      ? const ColoredBox(color: Colors.black)
                      : AppDrawer(openPage: web.openOwnerMenuPage),
                )
              : const _ResumeRouter(),
          debugShowCheckedModeBanner: false,
          // Start with just the bound card, without a home route underneath.
          onGenerateInitialRoutes: _initialEmbedId != null
              ? (name) => [
                  MaterialPageRoute<void>(
                    settings: RouteSettings(name: name),
                    builder: (context) =>
                        _embeddedFeed(context, _initialEmbedId!),
                  ),
                ]
              : _signInTarget == null
              ? null
              : (_) => [
                  publicFeedRoute(
                    RouteSettings(name: publicFeedPath(_signInTarget!)),
                    _signInTarget!,
                  ),
                  if (FirebaseAuth.instance.currentUser?.isAnonymous != false)
                    PageRouteBuilder<void>(
                      opaque: false,
                      transitionDuration: Duration.zero,
                      reverseTransitionDuration: Duration.zero,
                      pageBuilder: (_, _, _) => const ScaffoldMessenger(
                        child: Scaffold(
                          backgroundColor: Colors.transparent,
                          body: PasswordGate(
                            child: FeedSignInScreen(returnToAvatar: true),
                          ),
                        ),
                      ),
                    ),
                ],
          onGenerateRoute: (settings) {
            if (_initialEmbedId case final id?) {
              return _embeddedRoute(settings, id);
            }
            final name = settings.name ?? '';
            // Public Avatar Route: /avatar/<slug>
            try {
              final uri = Uri.parse(name);
              if (avatarEmbedId(uri) case final id?) {
                if (kIsWeb) {
                  // A late hash change must go through the public guest frame.
                  web.navigateTo(avatarEmbedLink(Uri.base.origin, id)).ignore();
                  return MaterialPageRoute<void>(
                    settings: settings,
                    builder: (_) => const SizedBox.shrink(),
                  );
                }
                return MaterialPageRoute<void>(
                  settings: settings,
                  builder: (_) => _AvatarEmbedGuard(
                    avatarId: id,
                    child: Navigator(
                      onGenerateRoute: (settings) =>
                          _embeddedRoute(settings, id),
                    ),
                  ),
                );
              }
              if (uri.path == '/media/checkout' &&
                  MediaCheckoutReturn.mediaSessionId(uri) != null) {
                return MaterialPageRoute<void>(
                  settings: settings,
                  builder: (_) => const _MediaCheckoutPage(),
                );
              }
              if (name == '/sign-in') {
                const signIn = PasswordGate(child: FeedSignInScreen());
                if (settings.arguments == AuthScreen.votePrompt ||
                    settings.arguments == AuthScreen.discoverySignIn ||
                    settings.arguments == AuthScreen.avatarMenuEntry) {
                  // Keep the avatar mounted behind the existing form in both directions.
                  return PageRouteBuilder<void>(
                    settings: settings,
                    opaque: false,
                    transitionDuration: Duration.zero,
                    reverseTransitionDuration: Duration.zero,
                    pageBuilder: (_, _, _) => const ScaffoldMessenger(
                      child: Scaffold(
                        backgroundColor: Colors.transparent,
                        body: signIn,
                      ),
                    ),
                  );
                }
                return MaterialPageRoute<void>(
                  settings: settings,
                  builder: (_) => signIn,
                );
              }
              if (uri.path == '/explore') {
                final visit = settings.arguments;
                final screen = ExploreScreen(
                  discovery: visit is GuestAvatarDiscovery ? visit : null,
                );
                if (kIsWeb && visit is GuestAvatarDiscovery) {
                  return PageRouteBuilder<void>(
                    settings: settings,
                    transitionDuration: Duration.zero,
                    reverseTransitionDuration: Duration.zero,
                    pageBuilder: (_, _, _) => AuthGate(publicFeed: screen),
                  );
                }
                return MaterialPageRoute(
                  settings: settings,
                  builder: (_) => AuthGate(publicFeed: screen),
                );
              }
              final section = _ownerSections[uri.path];
              if (section != null) {
                final args = settings.arguments;
                final id = switch (args) {
                  AvatarData a => a.id,
                  String id => id,
                  {'avatarId': String id} => id,
                  _ => uri.queryParameters['avatarId'],
                };
                final identified =
                    id != null && id.isNotEmpty && !id.contains('/');
                return MaterialPageRoute(
                  settings: identified
                      ? RouteSettings(
                          name: uri
                              .replace(
                                queryParameters: {
                                  ...uri.queryParameters,
                                  'avatarId': id,
                                },
                              )
                              .toString(),
                          arguments: args ?? {'avatarId': id},
                        )
                      : settings,
                  builder: section,
                );
              }
              final playlistPage = PlaylistPage.match(uri.pathSegments);
              if (playlistPage != null) {
                return MaterialPageRoute(
                  settings: settings,
                  builder: (context) => _playlistPage(context, playlistPage),
                );
              }
              if (uri.pathSegments case [
                'feed',
                final id,
              ] when id.isNotEmpty && !id.contains('/')) {
                if (uri.queryParameters['from'] == 'favorites' ||
                    uri.queryParameters['view'] == 'owner') {
                  // Previous builds bookmarked list selections as single cards.
                  return PageRouteBuilder<void>(
                    settings: const RouteSettings(name: '/home'),
                    transitionDuration: Duration.zero,
                    reverseTransitionDuration: Duration.zero,
                    pageBuilder: (_, _, _) => PasswordGate(
                      child: HomeNavigationScreen(
                        initialHomeAvatarId: id,
                        writeMemberAddress: true,
                      ),
                    ),
                  );
                }
                return publicFeedRoute(settings, id);
              }
              if (uri.path == '/avatar-chat') {
                if (settings.arguments is OwnerCardVisit) {
                  // The selected card and its player are already prepared. A
                  // cross-fade would keep the old list intercepting taps.
                  return PageRouteBuilder<void>(
                    settings: settings,
                    transitionDuration: Duration.zero,
                    reverseTransitionDuration: Duration.zero,
                    pageBuilder: (context, _, _) =>
                        buildAvatarChatRoute(context),
                  );
                }
                return MaterialPageRoute(
                  settings: settings,
                  builder: buildAvatarChatRoute,
                );
              }
              if (kIsWeb &&
                  const {
                    '/creator-landing.html',
                    '/promotion.html',
                  }.contains(uri.path) &&
                  ![
                    'order',
                    'campaign',
                    'purchases',
                    'template',
                  ].any(uri.queryParameters.containsKey)) {
                return MaterialPageRoute(
                  settings: settings,
                  builder: (_) => PasswordGate(
                    child: HomeNavigationScreen(initialOwnerPage: uri),
                  ),
                );
              }
              if (uri.pathSegments.length == 3 &&
                  uri.pathSegments.first == 'kampagne') {
                return MaterialPageRoute(
                  settings: settings,
                  builder: (_) => CampaignProduct(
                    id: uri.pathSegments[1],
                    index: int.tryParse(uri.pathSegments[2]) ?? -1,
                  ),
                );
              }
              if (uri.pathSegments.length == 2 &&
                  uri.pathSegments[0] == 'avatar') {
                final slug = uri.pathSegments[1];
                return MaterialPageRoute(
                  builder: (_) => PublicAvatarEntryScreen(slug: slug),
                  settings: settings,
                );
              }
            } catch (_) {}
            return null; // Standard-Routing benutzen
          },
          routes: _initialEmbedId != null
              ? const {}
              : {
                  for (final entry in _deferredRoutes.entries)
                    if (!_ownerSections.containsKey(entry.key))
                      entry.key: entry.value.build,
                  for (final entry in _legacyPlaylists.entries)
                    entry.key: (context) => _playlistPage(context, entry.value),
                  '/payment-overview': (_) => const PaymentOverviewScreen(),
                  '/subscription': (_) =>
                      const PasswordGate(child: SubscriptionScreen()),
                  '/home': (context) =>
                      const PasswordGate(child: HomeNavigationScreen()),
                  '/my-profile': (context) =>
                      const PasswordGate(child: HomeNavigationScreen.profile()),
                  '/seller-onboarding': (_) => StreamBuilder<User?>(
                    stream: FirebaseAuth.instance.authStateChanges(),
                    initialData: FirebaseAuth.instance.currentUser,
                    builder: (context, account) {
                      final user = account.data;
                      if (user == null &&
                          account.connectionState == ConnectionState.waiting) {
                        return const Scaffold(
                          body: Center(child: CircularProgressIndicator()),
                        );
                      }
                      if (web.hasSectionStart &&
                          ModalRoute.isCurrentOf(context) == true) {
                        WidgetsBinding.instance.addPostFrameCallback((_) {
                          if (!context.mounted ||
                              ModalRoute.isCurrentOf(context) != true ||
                              !web.hasSectionStart) {
                            return;
                          }
                          web.finishSectionStart();
                          if (web.takeStartupTab() == '/home') {
                            Navigator.of(context).maybePop();
                          }
                        });
                      }
                      return user == null
                          ? const AuthScreen()
                          : UserProfileScreen(key: ValueKey(user.uid));
                    },
                  ),
                  '/favorites': (context) {
                    final source = ModalRoute.settingsOf(context)?.arguments;
                    return PasswordGate(
                      child: HomeNavigationScreen(
                        initialIndex: 2,
                        initialFavoriteAvatar: source is FavoriteAvatarReturn
                            ? source
                            : null,
                      ),
                    );
                  },
                  '/profile': (context) => const UserProfilePublicScreen(),
                  '/avatar-upload': (context) =>
                      const AvatarUploadMemoriesScreen(),
                  '/avatar-list': (context) => const PasswordGate(
                    child: HomeNavigationScreen(initialIndex: 1),
                  ),
                  '/moments': (context) =>
                      const PasswordGate(child: HomeNavigationScreen.moments()),
                  '/shared-moments': (context) =>
                      const PasswordGate(child: HomeNavigationScreen.moments()),
                  // Stripe-Return-Ziel – wichtig, damit Uri (inkl. session_id) NICHT verloren geht
                  '/media/checkout': (context) => const _MediaCheckoutPage(),
                  ..._legalRoutes,
                  '/support': (context) => Scaffold(
                    appBar: AppBar(
                      title: Text(
                        context.watch<LocalizationService>().t('help'),
                      ),
                    ),
                    body: ListView(
                      padding: const EdgeInsets.all(16),
                      children: [
                        const ContractLinks(),
                        TextButton.icon(
                          icon: const Icon(Icons.email_outlined),
                          label: const Text('support@hauau.de'),
                          onPressed: () =>
                              launchUrl(Uri.parse('mailto:support@hauau.de')),
                        ),
                      ],
                    ),
                  ),
                  '/firebase-test': (context) => const FirebaseTestScreen(),
                  '/avatar-creation': (context) => const AvatarCreationScreen(),
                  '/language': (context) => const LanguageScreen(),
                  // Avatar Editor wird jetzt über Avatar Details aufgerufen
                },
          // Engineering-Observer entfernt
        );
      },
    );
    return MultiProvider(
      providers: [
        Provider<VideoStreamService>(create: (_) => VideoStreamService()),
        Provider<AuthService>(create: (_) => AuthService()),
        ChangeNotifierProvider<LanguageService>(
          create: (_) => LanguageService(
            auth: EmbedSession.auth,
            watchProfile: EmbedSession.active
                ? (_) => const Stream.empty()
                : null,
            initialLanguageCode: initialCode,
            supportedLanguageCodes: _supportedLocales
                .map((locale) => locale.toLanguageTag())
                .toSet(),
          ),
        ),
        ChangeNotifierProvider<LocalizationService>(
          create: (_) =>
              startupLocalization ??
              LocalizationService(preloadLanguageCode: initialCode),
        ),
      ],
      child: app,
    );
  }
}

/// Fängt App-Resume nach externen Flows (z.B. Stripe Checkout) ab
class _ResumeRouter extends StatefulWidget {
  const _ResumeRouter();

  @override
  State<_ResumeRouter> createState() => _ResumeRouterState();
}

class _ResumeRouterState extends State<_ResumeRouter>
    with WidgetsBindingObserver {
  String? _lastHandledSessionId;
  bool _homeWasVisible = false;
  // AuthGate restores the sign-in. The requested return tab is known already.
  late final _entry = kIsWeb ? Uri.tryParse(Uri.base.fragment) : null;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    // Direkt nach Build einmal prüfen (Kaltstart)
    WidgetsBinding.instance.addPostFrameCallback(
      (_) => _handleResumeDeepLink(),
    );
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _handleResumeDeepLink();
    }
  }

  void _handleResumeDeepLink() {
    try {
      final uri = Uri.base;
      final sessionId = uri.queryParameters['session_id'];
      if (sessionId == null || sessionId.isEmpty) return;
      if (uri.path == '/credits-shop' ||
          Uri.tryParse(uri.fragment)?.path == '/credits-shop') {
        return;
      }
      if (_lastHandledSessionId == sessionId) {
        return; // doppelte Navigation vermeiden
      }
      _lastHandledSessionId = sessionId;

      final flowType = uri.queryParameters['type'];
      if (MediaCheckoutReturn.mediaSessionId(uri) != null ||
          flowType == 'media') {
        // NICHT hier verarbeiten - lasse _MediaCheckoutPage das übernehmen
        return;
      }

      final navigator = Navigator.of(context);
      navigator.pushNamed(
        '/payment-overview',
        arguments: {'sessionId': sessionId},
      );
    } catch (_) {
      debugPrint('Zahlungsrückkehr konnte nicht geöffnet werden.');
    }
  }

  @override
  Widget build(BuildContext context) {
    // On a direct avatar link the parent owns the guarded return destination.
    // Its list subscribes only when visible. Role resolution can run meanwhile.
    if (_entry != null && _isOwnerSection(_entry)) {
      return const PasswordGate(child: AuthGate(initialTab: 1));
    }
    if (_entry?.path == '/avatar-chat' &&
        _entry?.queryParameters['mode'] == 'private' &&
        ModalRoute.isCurrentOf(context) == false) {
      return const SizedBox.shrink();
    }
    if (_entry?.path == '/avatar-chat' ||
        _entry?.pathSegments.firstOrNull == 'feed') {
      return const PasswordGate(
        child: AuthGate(publicLanding: true, prepareAvatarReturn: true),
      );
    }
    if (!_homeWasVisible) {
      _homeWasVisible = ModalRoute.isCurrentOf(context) ?? true;
    }
    return _homeWasVisible
        ? const PasswordGate(child: AuthGate(publicLanding: true))
        : const SizedBox.shrink();
  }
}

class _MediaCheckoutPage extends StatefulWidget {
  const _MediaCheckoutPage();

  @override
  State<_MediaCheckoutPage> createState() => _MediaCheckoutPageState();
}

class _MediaCheckoutPageState extends State<_MediaCheckoutPage> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _process());
  }

  Future<void> _process() async {
    final session = MediaCheckoutReturn.mediaSessionId(
      Uri.base,
      checkoutPage: true,
    );
    if (session != null) {
      await MediaCheckoutReturn.remember(session);
    }
    if (mounted) {
      Navigator.of(context).pushNamedAndRemoveUntil('/home', (_) => false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return const Scaffold(
      backgroundColor: Colors.black,
      body: Center(child: CircularProgressIndicator()),
    );
  }
}

final _legalRoutes = <String, WidgetBuilder>{
  '/legal-terms': (_) => const TermsWidget(),
  '/legal-imprint': (_) => const ImprintWidget(),
  '/legal-privacy': (_) => const PrivacyWidget(),
};

Route<dynamic> _embeddedRoute(RouteSettings settings, String id) =>
    avatarEmbedRoute(
      settings,
      avatar: (context) => _embeddedFeed(context, id),
      legal: _legalRoutes,
    );

Widget _embeddedFeed(BuildContext context, String id) => ExploreScreen(
  initialAvatarId: id,
  publicEntry: true,
  embeddedPages: context.read<PublicAvatarPages>(),
);

class _AvatarEmbedGuard extends StatefulWidget {
  const _AvatarEmbedGuard({required this.avatarId, required this.child});
  final String avatarId;
  final Widget child;

  @override
  State<_AvatarEmbedGuard> createState() => _AvatarEmbedGuardState();
}

class _AvatarEmbedGuardState extends State<_AvatarEmbedGuard> {
  late final pages = PublicAvatarService.embedded(widget.avatarId);

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<List<AvatarData>?>(
      stream: pages.results,
      builder: (context, snap) {
        final avatar = snap.data?.firstOrNull;
        if (avatar != null &&
            avatar.id == widget.avatarId &&
            avatar.offersPrivateChat) {
          return Provider<PublicAvatarPages>.value(
            value: pages,
            child: AvatarEmbed(avatarId: widget.avatarId, child: widget.child),
          );
        }
        return Material(
          color: Colors.black,
          child: Center(
            child:
                snap.hasError ||
                    widget.avatarId.isEmpty ||
                    snap.connectionState == ConnectionState.done
                ? Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        context.watch<LocalizationService>().t(
                          'access.unavailable',
                        ),
                      ),
                      if (widget.avatarId.isNotEmpty)
                        IconButton(
                          onPressed: pages.retry,
                          icon: const Icon(Icons.refresh),
                        ),
                    ],
                  )
                : const CircularProgressIndicator(),
          ),
        );
      },
    );
  }
}
