import 'services/media_checkout_return.dart';

import 'package:flutter/material.dart';
import 'widgets/campaign_entry.dart';
import 'widgets/app_drawer.dart';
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
import 'widgets/deferred_route.dart';
import 'widgets/responsive_content_wrapper.dart';
import 'screens/auth_screen.dart';
import 'services/video_stream_service.dart';
import 'services/auth_service.dart';
import 'services/language_service.dart';
import 'services/localization_service.dart';
import 'web/web_helpers.dart' as web;
import 'screens/avatar_upload_memories_screen.dart';
import 'screens/avatar_details_screen.dart' deferred as details;
import 'screens/deferred_avatar_chat.dart';
import 'screens/media_gallery_screen.dart' deferred as gallery;
import 'screens/playlist_list_screen.dart' deferred as playlists;
import 'screens/playlist_scheduler_screen.dart' deferred as scheduler;
import 'screens/playlist_timeline_screen.dart' deferred as timeline;
import 'screens/bol_screen.dart';
import 'screens/avatar_review_facts_screen.dart';
import 'screens/credits_shop_screen.dart' deferred as credits;
import 'screens/payment_overview_screen.dart';
import 'screens/seller_sales_screen.dart' deferred as sales;
import 'screens/payment_methods_screen.dart' deferred as payment_methods;
import 'screens/home_navigation_screen.dart';
import 'screens/explore_screen.dart';
import 'screens/user_profile_public_screen.dart';
import 'screens/user_profile_screen.dart' deferred as seller_profile;
import 'screens/public_avatar_entry_screen.dart';
import 'models/playlist_models.dart';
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
  if (kIsWeb) web.recordStartupFirebaseApp();

  // Firestore: Offline-Persistenz deaktivieren, um LevelDB-LOCKs zu vermeiden (z.B. bei parallel laufenden Instanzen)
  try {
    FirebaseFirestore.instance.settings = const Settings(
      persistenceEnabled: false,
    );
  } catch (_) {
    // still starten – falls Settings bereits gesetzt wurden
  }

  // Web uses Firebase Auth's popup directly. Only native login uses this SDK.
  if (!kIsWeb) await GoogleSignIn.instance.initialize();

  // Firebase Auth Sprache auf Gerätesprache setzen
  await FirebaseAuth.instance.setLanguageCode(null);

  // Debug: Base-URL ausgeben immer
  // debugPrint('BASE=${EnvService.memoryApiBaseUrl()}');

  // Engineering-Anker nur im Debug registrieren (kein Boot-Log)
  // Engineering-Logs vollständig entfernt

  runApp(const HauauApp());
}

Future<void> main() async {
  // Default-Einstieg nutzt DEV-Konfiguration; für Prod bitte `main_prod.dart` verwenden.
  await bootstrapHauauApp(
    firebaseOptions: DefaultFirebaseOptions.currentPlatform,
  );
}

final _deferredRoutes = <String, WidgetBuilder>{
  '/avatar-details': DeferredRoute(
    details.loadLibrary,
    (_) => details.AvatarDetailsScreen(),
  ).build,
  '/credits-shop': DeferredRoute(
    credits.loadLibrary,
    (_) => credits.CreditsShopScreen(),
  ).build,
  '/seller-onboarding': DeferredRoute(
    seller_profile.loadLibrary,
    (_) => StreamBuilder<User?>(
      stream: FirebaseAuth.instance.authStateChanges(),
      initialData: FirebaseAuth.instance.currentUser,
      builder: (_, account) =>
          account.connectionState == ConnectionState.waiting &&
              account.data == null
          ? const Scaffold(body: Center(child: CircularProgressIndicator()))
          : account.data == null
          ? const AuthScreen()
          : seller_profile.UserProfileScreen(key: ValueKey(account.data!.uid)),
    ),
  ).build,
  '/seller-sales': DeferredRoute(
    sales.loadLibrary,
    (_) => sales.SellerSalesScreen(),
  ).build,
  '/payment-methods': DeferredRoute(
    payment_methods.loadLibrary,
    (_) => payment_methods.PaymentMethodsScreen(),
  ).build,
  '/media-gallery': DeferredRoute(gallery.loadLibrary, (context) {
    final args = ModalRoute.of(context)!.settings.arguments as Map?;
    return gallery.MediaGalleryScreen(
      avatarId: args?['avatarId'] as String? ?? '',
      fromScreen: args?['fromScreen'] as String?,
    );
  }).build,
  '/playlist-list': DeferredRoute(playlists.loadLibrary, (context) {
    final args = ModalRoute.of(context)!.settings.arguments as Map?;
    return playlists.PlaylistListScreen(
      avatarId: args?['avatarId'] as String? ?? '',
      fromScreen: args?['fromScreen'] as String?,
    );
  }).build,
  '/playlist-edit': DeferredRoute(scheduler.loadLibrary, (context) {
    final playlist = ModalRoute.of(context)!.settings.arguments as Playlist;
    return scheduler.PlaylistSchedulerScreen(playlist: playlist);
  }).build,
  '/playlist-timeline': DeferredRoute(timeline.loadLibrary, (context) {
    final playlist = ModalRoute.of(context)!.settings.arguments as Playlist;
    return timeline.PlaylistTimelineScreen(playlist: playlist);
  }).build,
};

class HauauApp extends StatelessWidget {
  const HauauApp({super.key});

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
    Locale('ta'),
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

  @override
  Widget build(BuildContext context) {
    final initialCode = basicLocaleListResolution(
      WidgetsBinding.instance.platformDispatcher.locales,
      _supportedLocales,
    ).toLanguageTag();

    final Widget app = Consumer<LanguageService>(
      builder: (context, langSvc, _) {
        Locale? forced;
        final lc = langSvc.languageCode;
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
          localizationsDelegates: const [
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
            return ResponsiveContentWrapper(child: child ?? const SizedBox());
          },
          home: kIsWeb && Uri.base.path == '/owner-menu.html'
              ? StreamBuilder<User?>(
                  stream: FirebaseAuth.instance.authStateChanges(),
                  initialData: FirebaseAuth.instance.currentUser,
                  builder: (context, account) =>
                      account.data == null ||
                          !context.watch<LocalizationService>().hasLoaded(
                            desiredCode,
                          )
                      ? const ColoredBox(color: Colors.black)
                      : AppDrawer(openPage: web.openOwnerMenuPage),
                )
              : const _ResumeRouter(child: PasswordGate(child: AuthGate())),
          debugShowCheckedModeBanner: false,
          onGenerateRoute: (settings) {
            final name = settings.name ?? '';
            // Public Avatar Route: /avatar/<slug>
            try {
              final uri = Uri.parse(name);
              if (uri.path == '/avatar-chat') {
                return MaterialPageRoute(
                  settings: settings,
                  builder: avatarChatRoute.build,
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
          routes: {
            ..._deferredRoutes,
            '/payment-overview': (_) => const PaymentOverviewScreen(),
            '/home': (context) =>
                const PasswordGate(child: HomeNavigationScreen()),
            '/my-profile': (context) =>
                const PasswordGate(child: HomeNavigationScreen.profile()),
            // Embed-Route: erwartet avatarId via Query (?avatarId=...) oder Route-Args
            '/embed': (context) => const _EmbedAvatarPage(),
            '/explore': (context) => const ExploreScreen(),
            '/favorites': (context) => const PasswordGate(
              child: HomeNavigationScreen(initialIndex: 2),
            ),
            '/profile': (context) => const UserProfilePublicScreen(),
            '/avatar-upload': (context) => const AvatarUploadMemoriesScreen(),
            '/avatar-chat': avatarChatRoute.build,
            '/avatar-list': (context) => const PasswordGate(
              child: HomeNavigationScreen(initialIndex: 1),
            ),
            // BOL – Book of Life
            '/bol': (context) {
              final args = ModalRoute.of(context)!.settings.arguments as Map?;
              final avatarId = (args?['avatarId'] as String?) ?? '';
              final fromScreen = args?['fromScreen'] as String?;
              final target = avatarId.isEmpty && kIsWeb
                  ? web.getSessionStorage('last_bol_avatar') ?? ''
                  : avatarId;
              return AccountSessionView(
                ownerAvatarId: target,
                child: BolScreen(avatarId: target, fromScreen: fromScreen),
              );
            },
            '/moments': (context) =>
                const PasswordGate(child: HomeNavigationScreen.moments()),
            '/shared-moments': (context) =>
                const PasswordGate(child: HomeNavigationScreen.moments()),
            // Stripe-Return-Ziel – wichtig, damit Uri (inkl. session_id) NICHT verloren geht
            '/media/checkout': (context) => const _MediaCheckoutPage(),
            '/avatar-review-facts': (context) {
              final args = ModalRoute.of(context)!.settings.arguments as Map?;
              final avatarId = (args?['avatarId'] as String?) ?? '';
              final fromScreen = args?['fromScreen'] as String?;
              return AccountSessionView(
                ownerAvatarId: avatarId,
                child: AvatarReviewFactsScreen(
                  avatarId: avatarId,
                  fromScreen: fromScreen,
                ),
              );
            },
            '/legal-terms': (context) => const TermsWidget(),
            '/legal-imprint': (context) => const ImprintWidget(),
            '/legal-privacy': (context) => const PrivacyWidget(),
            '/support': (context) => Scaffold(
              appBar: AppBar(
                title: Text(context.watch<LocalizationService>().t('help')),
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
            initialLanguageCode: initialCode,
            supportedLanguageCodes: _supportedLocales
                .map((locale) => locale.toLanguageTag())
                .toSet(),
          ),
        ),
        ChangeNotifierProvider<LocalizationService>(
          create: (_) => LocalizationService(preloadLanguageCode: initialCode),
        ),
      ],
      child: app,
    );
  }
}

/// Fängt App-Resume nach externen Flows (z.B. Stripe Checkout) ab
class _ResumeRouter extends StatefulWidget {
  final Widget child;
  const _ResumeRouter({required this.child});

  @override
  State<_ResumeRouter> createState() => _ResumeRouterState();
}

class _ResumeRouterState extends State<_ResumeRouter>
    with WidgetsBindingObserver {
  String? _lastHandledSessionId;
  bool _homeWasVisible = false;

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
    // Navigator keeps '/' under a direct link. Start its home subscriptions
    // on first display, while continuing to observe checkout returns above.
    if (!_homeWasVisible) {
      _homeWasVisible = ModalRoute.isCurrentOf(context) ?? true;
    }
    return _homeWasVisible ? widget.child : const SizedBox.shrink();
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

/// Leichte Embed-Seite: fordert Login, leitet danach in AvatarDetails (embed=true)
class _EmbedAvatarPage extends StatefulWidget {
  const _EmbedAvatarPage();
  @override
  State<_EmbedAvatarPage> createState() => _EmbedAvatarPageState();
}

class _EmbedAvatarPageState extends State<_EmbedAvatarPage> {
  User? _user;
  late final Stream<User?> _authStream;
  String _avatarId = '';
  bool _navigated = false;

  @override
  void initState() {
    super.initState();
    _authStream = FirebaseAuth.instance.authStateChanges();
    _extractAvatarId();
  }

  void _extractAvatarId() {
    try {
      // 1) Query ?avatarId=...
      final uri = Uri.base;
      final fromQuery = (uri.queryParameters['avatarId'] ?? '').trim();
      if (fromQuery.isNotEmpty) {
        _avatarId = fromQuery;
        return;
      }
      // 2) Pfad /embed/<avatarId>
      final seg = uri.pathSegments;
      if (seg.isNotEmpty && seg.first == 'embed' && seg.length >= 2) {
        _avatarId = seg[1].trim();
      }
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<User?>(
      stream: _authStream,
      builder: (context, snap) {
        _user = snap.data;
        if (snap.connectionState == ConnectionState.waiting) {
          return const Scaffold(
            backgroundColor: Colors.black,
            body: Center(child: CircularProgressIndicator()),
          );
        }
        if (_user == null) {
          // Login erforderlich
          return const AuthScreen();
        }
        // Eingeloggt → sauber in Avatar Details navigieren (embed)
        if (!_navigated) {
          _navigated = true;
          WidgetsBinding.instance.addPostFrameCallback((_) {
            Navigator.of(context).pushReplacementNamed(
              '/avatar-details',
              arguments: {
                'avatarId': _avatarId,
                'embed': true,
                'fromScreen': 'embed',
              },
            );
          });
        }
        return const Scaffold(
          backgroundColor: Colors.black,
          body: Center(child: CircularProgressIndicator()),
        );
      },
    );
  }
}
