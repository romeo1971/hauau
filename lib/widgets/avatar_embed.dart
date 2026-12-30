import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/localization_service.dart';

String avatarEmbedLink(String origin, String id) => Uri.parse(
  origin,
).replace(path: '/embed.html', queryParameters: {'avatarId': id}).toString();

Uri avatarSignInLink(String origin, String id) {
  final path = Uri(
    pathSegments: ['', 'feed', id],
    queryParameters: {'signIn': '1'},
  );
  return Uri.parse('$origin/#$path');
}

String? avatarSignInTarget(Uri location) {
  final target = Uri.tryParse(location.fragment);
  if (target == null || target.queryParameters['signIn'] != '1') return null;
  return switch (target.pathSegments) {
    ['feed', final id]
        when id.isNotEmpty && id.length <= 1500 && !id.contains('/') =>
      id,
    _ => null,
  };
}

class AvatarEmbed extends InheritedWidget {
  const AvatarEmbed({super.key, required this.avatarId, required super.child});

  final String avatarId;

  static String? of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<AvatarEmbed>()?.avatarId;

  static Future<void> openSignIn(BuildContext context, String id) async {
    try {
      if (await launchUrl(
        avatarSignInLink(Uri.base.origin, id),
        webOnlyWindowName: '_blank',
      )) {
        return;
      }
    } catch (_) {
      // The embedding site's popup policy may prevent opening a new tab.
    }
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: SelectableText(
            avatarSignInLink(Uri.base.origin, id).toString(),
          ),
        ),
      );
    }
  }

  @override
  bool updateShouldNotify(AvatarEmbed oldWidget) =>
      avatarId != oldWidget.avatarId;
}

class AvatarSignInButton extends StatelessWidget {
  const AvatarSignInButton(this.id, {super.key});
  final String id;

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    return IconButton(
      tooltip: "${loc.t('auth.login')} / ${loc.t('auth.register')}",
      icon: const Icon(Icons.login, color: Colors.white),
      onPressed: () => AvatarEmbed.openSignIn(context, id),
    );
  }
}

/// Keep the launch URL even while a legal page is on top. A named
/// navigation outside this frame must not construct a second feed or Home.
Route<dynamic> avatarEmbedRoute(
  RouteSettings requested, {
  required WidgetBuilder avatar,
  required Map<String, WidgetBuilder> legal,
}) {
  final page = legal[requested.name];
  return PageRouteBuilder<dynamic>(
    settings: RouteSettings(arguments: requested.arguments),
    opaque: false,
    transitionDuration: Duration.zero,
    reverseTransitionDuration: Duration.zero,
    pageBuilder: (context, _, _) {
      final route = ModalRoute.of(context)!;
      // pushReplacement or a stack reset can remove the original root.
      if (route.isFirst) return avatar(context);
      if (page != null) return page(context);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (route.isActive && !route.isFirst) {
          route.navigator?.removeRoute(route);
        }
      });
      return const SizedBox.shrink();
    },
  );
}
