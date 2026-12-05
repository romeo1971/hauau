import 'package:flutter/material.dart';
import 'campaign_entry.dart';
// no web redirects for legal pages; render in-app screens
import 'package:firebase_auth/firebase_auth.dart';
import 'package:provider/provider.dart';
import '../services/auth_service.dart';
import '../services/localization_service.dart';
import '../theme/app_theme.dart';
import '../screens/auth_screen.dart';
import '../screens/home_navigation_screen.dart';
import 'package:flutter/foundation.dart' show kIsWeb;

class AppDrawer extends StatelessWidget {
  const AppDrawer({super.key, this.openPage});

  // Standalone web tools keep their document while this same drawer is open.
  final ValueChanged<Uri>? openPage;

  @override
  Widget build(BuildContext context) {
    final user = FirebaseAuth.instance.currentUser;
    final signedIn = user != null && !user.isAnonymous;
    final authService = Provider.of<AuthService>(context, listen: false);
    final navigator = Navigator.of(context);
    void openHomepage() {
      if (openPage != null) {
        openPage!(Uri.base.resolve('/'));
        return;
      }
      navigator.pop();
      var foundHomepage = false;
      navigator.popUntil((route) {
        foundHomepage = route.settings.name == '/';
        return foundHomepage || route.isFirst;
      });
      if (!foundHomepage) navigator.pushReplacementNamed('/');
    }

    void openInHome(
      String route,
      ValueChanged<HomeNavigationScreenState> select,
    ) {
      navigator.pop(); // Close this drawer's local history entry first.
      if (!HomeNavigationScreenState.returnToHome(navigator, select)) {
        navigator.pushNamed(route);
      }
    }

    final openTool =
        openPage ??
        (kIsWeb
            ? (Uri page) {
                final route = Uri(
                  path: page.path,
                  query: page.hasQuery ? page.query : null,
                );
                openInHome(
                  route.toString(),
                  (home) => home.openOwnerTool(page),
                );
              }
            : null);

    void navigate(String route, {Object? arguments}) {
      if (openPage != null) {
        openPage!(
          route == '/support'
              ? Uri.base.resolve('/support.html')
              : Uri.base.resolve('/#$route'),
        );
        return;
      }
      navigator.pop();
      navigator.pushNamed(route, arguments: arguments);
    }

    return Drawer(
      backgroundColor: Colors.black,
      child: Column(
        children: [
          if (!signedIn)
            SizedBox(
              height: 156,
              width: double.infinity,
              child: Semantics(
                link: true,
                label:
                    'hauau – ${context.watch<LocalizationService>().t('navigation.home')}',
                child: InkWell(
                  onTap: openHomepage,
                  child: Center(
                    child: Image.asset(
                      'assets/logo/logo_hauau.png',
                      width: 204,
                      excludeFromSemantics: true,
                    ),
                  ),
                ),
              ),
            )
          else
            Container(
              width: double.infinity,
              padding: const EdgeInsets.fromLTRB(16, 24, 16, 16),
              decoration: const BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [
                    Color(0xFFE91E63), // Magenta
                    AppColors.lightBlue, // Blue
                    Color(0xFF00E5FF), // Cyan
                  ],
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  CircleAvatar(
                    radius: 30,
                    backgroundColor: Colors.white,
                    foregroundImage: user.photoURL != null
                        ? NetworkImage(user.photoURL!)
                        : null,
                    onForegroundImageError: user.photoURL != null
                        ? (_, _) {}
                        : null,
                    child: const Icon(
                      Icons.person,
                      size: 30,
                      color: AppColors.accentGreenDark,
                    ),
                  ),
                  const SizedBox(height: 12),
                  Text(
                    user.displayName ?? 'Benutzer',
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 18,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  Text(
                    user.email ?? '',
                    style: TextStyle(
                      color: Colors.white.withValues(alpha: 0.8),
                      fontSize: 14,
                    ),
                  ),
                ],
              ),
            ),

          // Menü-Einträge
          Expanded(
            child: ListView(
              padding: EdgeInsets.zero,
              children: [
                if (signedIn) ...[
                  _buildDrawerItem(
                    context,
                    icon: Icons.bolt,
                    title: 'Firebase Test',
                    onTap: () => navigate('/firebase-test'),
                  ),
                  const Divider(color: Colors.grey),
                  _buildDrawerItem(
                    context,
                    icon: Icons.person,
                    title: context.read<LocalizationService>().t('profile'),
                    onTap: () {
                      if (openPage != null) {
                        navigate('/my-profile');
                      } else {
                        openInHome(
                          kIsWeb ? '/my-profile' : '/seller-onboarding',
                          (home) => home.openProfile(),
                        );
                      }
                    },
                  ),
                ],

                _buildDrawerItem(
                  context,
                  icon: Icons.description,
                  title: context.read<LocalizationService>().t('terms'),
                  onTap: () => navigate('/legal-terms'),
                ),

                _buildDrawerItem(
                  context,
                  icon: Icons.info,
                  title: context.read<LocalizationService>().t('imprint'),
                  onTap: () => navigate('/legal-imprint'),
                ),

                _buildDrawerItem(
                  context,
                  icon: Icons.privacy_tip,
                  title: context.read<LocalizationService>().t('privacy'),
                  onTap: () => navigate('/legal-privacy'),
                ),

                const Divider(color: Colors.grey),

                if (signedIn) ...[
                  CreatorPagesButton(openPage: openTool),
                  OwnerOffersButton(
                    key: ValueKey(user.uid),
                    openPage: openTool,
                  ),
                  _buildDrawerItem(
                    context,
                    icon: Icons.account_balance_wallet,
                    title: 'Zahlungen & Credits',
                    onTap: () => navigate('/payment-overview'),
                  ),
                ],

                _buildDrawerItem(
                  context,
                  icon: Icons.language,
                  title: context.read<LocalizationService>().t('menuLanguage'),
                  onTap: () => navigate('/language'),
                ),

                _buildDrawerItem(
                  context,
                  icon: Icons.help,
                  title: context.read<LocalizationService>().t('help'),
                  onTap: () => navigate('/support'),
                ),
              ],
            ),
          ),

          if (HomeNavigationScreenState.showsAdminReturn(navigator))
            ListTile(
              leading: const Icon(Icons.admin_panel_settings),
              title: Text(
                context.read<LocalizationService>().t('ghost.adminView'),
              ),
              onTap: () {
                navigator.pop();
                HomeNavigationScreenState.returnToHome(
                  navigator,
                  (home) => home.returnToAdmin(),
                );
              },
            ),
          // Footer mit Logout
          _DrawerAuthFooter(
            child: ListTile(
              leading: ShaderMask(
                shaderCallback: (bounds) => const LinearGradient(
                  colors: [
                    Color(0xFFE91E63),
                    AppColors.lightBlue,
                    Color(0xFF00E5FF),
                  ],
                ).createShader(bounds),
                child: Icon(
                  signedIn ? Icons.logout : Icons.login,
                  color: Colors.white,
                ),
              ),
              title: ShaderMask(
                shaderCallback: (bounds) => const LinearGradient(
                  colors: [
                    Color(0xFFE91E63),
                    AppColors.lightBlue,
                    Color(0xFF00E5FF),
                  ],
                ).createShader(bounds),
                child: Text(
                  context.read<LocalizationService>().t(
                    signedIn ? 'logout' : 'auth.login',
                  ),
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              onTap: () async {
                if (!signedIn) {
                  navigate('/sign-in', arguments: AuthScreen.avatarMenuEntry);
                  return;
                }
                final messenger = ScaffoldMessenger.of(context);
                final errorMessage = context.read<LocalizationService>().t(
                  'auth.errorNetworkFailed',
                );
                if (openPage == null) navigator.pop();
                try {
                  await authService.signOut();
                } catch (_) {
                  if (messenger.mounted) {
                    messenger.showSnackBar(
                      SnackBar(content: Text(errorMessage)),
                    );
                  }
                  return;
                }
                if (openPage != null) {
                  openPage!(Uri.base.resolve('/#/sign-in'));
                } else if (navigator.mounted) {
                  navigator.pushNamedAndRemoveUntil('/sign-in', (_) => false);
                }
              },
              hoverColor: Colors.white.withValues(alpha: 0.1),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildDrawerItem(
    BuildContext context, {
    required IconData icon,
    required String title,
    required VoidCallback onTap,
    Color? textColor,
  }) {
    return ListTile(
      leading: Icon(icon, color: textColor ?? Colors.white),
      title: Text(
        title,
        style: TextStyle(color: textColor ?? Colors.white, fontSize: 16),
      ),
      onTap: onTap,
      hoverColor: AppColors.accentGreenDark.withValues(alpha: 0.1),
    );
  }
}

class _DrawerAuthFooter extends StatelessWidget {
  const _DrawerAuthFooter({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) => Container(
    decoration: BoxDecoration(
      border: Border(top: BorderSide(color: Colors.grey.shade800)),
    ),
    child: kIsWeb
        ? Stack(
            children: [
              // Keep clicks on this tile from reaching the feed iframe below.
              Positioned.fill(
                child: HtmlElementView.fromTagName(
                  tagName: 'div',
                  isVisible: false,
                ),
              ),
              child,
            ],
          )
        : child,
  );
}
