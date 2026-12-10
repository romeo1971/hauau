import 'dart:async';

import 'package:flutter/material.dart';
import 'package:font_awesome_flutter/font_awesome_flutter.dart';

import '../../services/avatar_social_accounts.dart';
import '../../services/env_service.dart';
import 'instagram.dart';
import 'linkedin.dart';
import 'tiktok.dart';
import 'x.dart';

class AvatarSocialMenu extends StatelessWidget {
  const AvatarSocialMenu({
    super.key,
    required this.avatarId,
    required this.height,
    required this.onOpenEmbed,
    this.watchProviders = watchAvatarSocialProviders,
  });
  final String avatarId;
  final double height;
  final ValueChanged<String> onOpenEmbed;
  final Stream<List<String>> Function(String avatarId) watchProviders;

  @override
  Widget build(BuildContext context) {
    return _SocialMenuSource(
      key: ValueKey(avatarId),
      watch: () => watchProviders(avatarId),
      builder: (links, updates) {
        if (links.isEmpty) return const SizedBox.shrink();
        return SizedBox(
          width: 56,
          height: height,
          child: ElevatedButton(
            onPressed: () =>
                _openSocialMenu(context, avatarId, updates, onOpenEmbed),
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.black.withValues(alpha: 0.7),
              foregroundColor: Colors.white,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
              ),
              padding: EdgeInsets.zero,
            ),
            child: const FaIcon(
              FontAwesomeIcons.globe,
              size: 20,
              color: Colors.white,
            ),
          ),
        );
      },
    );
  }
}

void _openSocialMenu(
  BuildContext feedContext,
  String avatarId,
  Stream<List<String>> updates,
  ValueChanged<String> onOpenEmbed,
) async {
  await showDialog(
    context: feedContext,
    barrierDismissible: true,
    barrierColor: Colors.transparent,
    builder: (_) => StreamBuilder<List<String>>(
      stream: updates,
      builder: (context, snapshot) {
        final links = snapshot.connectionState == ConnectionState.done
            ? const <String>[]
            : snapshot.data ?? const [];
        return Stack(
          children: [
            // Schließen bei Tap außerhalb
            Positioned.fill(
              child: GestureDetector(onTap: () => Navigator.of(context).pop()),
            ),
            // Dropup Panel
            Positioned(
              right: 12,
              bottom: 88,
              child: Material(
                color: Colors.transparent,
                child: Container(
                  width: 200,
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  decoration: BoxDecoration(
                    gradient: const LinearGradient(
                      colors: [
                        Color(0xFFE91E63),
                        Color(0xFF8AB4F8),
                        Color(0xFF00E5FF),
                      ],
                      stops: [0.0, 0.5, 1.0],
                    ),
                    borderRadius: BorderRadius.circular(12),
                    boxShadow: const [
                      BoxShadow(color: Colors.black54, blurRadius: 12),
                    ],
                  ),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: links.map((provider) {
                      return InkWell(
                        borderRadius: BorderRadius.circular(12),
                        onTap: () {
                          Navigator.of(context).pop();
                          final p = provider.toLowerCase();
                          if (p == 'tiktok') {
                            openTikTokOverview(feedContext, avatarId);
                          } else if (p == 'instagram') {
                            openInstagramProfile(feedContext, avatarId);
                          } else if (p == 'linkedin') {
                            openLinkedInOverview(feedContext, avatarId);
                          } else if (p == 'x' || p == 'twitter') {
                            openXOverview(feedContext, avatarId);
                          } else {
                            final embedUrl = _buildSocialEmbedUrl(
                              provider,
                              avatarId,
                            );
                            onOpenEmbed(embedUrl);
                          }
                        },
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 12,
                            vertical: 10,
                          ),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.center,
                            children: [
                              _whiteIcon(provider, size: 18),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Text(
                                  provider,
                                  textAlign: TextAlign.left,
                                  style: const TextStyle(
                                    color: Colors.white,
                                    fontSize: 14,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      );
                    }).toList(),
                  ),
                ),
              ),
            ),
          ],
        );
      },
    ),
  );
}

// (Legacy GMBC-Button entfernt – aktuell nicht genutzt)

Widget _brandBtn(Widget icon, VoidCallback onTap) {
  return SizedBox(
    width: 48,
    height: 48,
    child: ElevatedButton(
      onPressed: onTap,
      style: ElevatedButton.styleFrom(
        backgroundColor: Colors.black.withValues(alpha: 0.7),
        foregroundColor: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        padding: EdgeInsets.zero,
      ),
      child: icon,
    ),
  );
}

// (Legacy GMBC-Button entfernt – aktuell nicht genutzt)

String _buildSocialEmbedUrl(String provider, String avatarId) {
  final p = provider.toLowerCase();
  if (p == 'instagram') {
    return '${EnvService.cloudFunctionsBaseUrl()}/socialEmbedPage?provider=instagram&avatarId=$avatarId';
  }
  if (p == 'facebook') {
    return '${EnvService.cloudFunctionsBaseUrl()}/socialEmbedPage?provider=facebook&avatarId=$avatarId';
  }
  if (p == 'tiktok') {
    return '${EnvService.cloudFunctionsBaseUrl()}/socialEmbedPage?provider=tiktok&avatarId=$avatarId';
  }
  return 'about:blank';
}

String _detectProvider(String url) {
  final u = url.toLowerCase();
  if (u.contains('instagram.com')) return 'Instagram';
  if (u.contains('facebook.com')) return 'Facebook';
  if (u.contains('tiktok.com')) return 'TikTok';
  if (u.contains('x.com') || u.contains('twitter.com')) return 'X';
  if (u.contains('linkedin.com')) return 'LinkedIn';
  return 'Website';
}

Widget _brandIcon(String provider, {double size = 20}) {
  switch (provider.toLowerCase()) {
    case 'instagram':
      return FaIcon(
        FontAwesomeIcons.instagram,
        color: const Color(0xFFE4405F),
        size: size,
      );
    case 'facebook':
      return FaIcon(
        FontAwesomeIcons.facebook,
        color: const Color(0xFF1877F2),
        size: size,
      );
    case 'x':
      return FaIcon(FontAwesomeIcons.xTwitter, color: Colors.white, size: size);
    case 'tiktok':
      return FaIcon(FontAwesomeIcons.tiktok, color: Colors.white, size: size);
    case 'linkedin':
      return FaIcon(
        FontAwesomeIcons.linkedin,
        color: const Color(0xFF0A66C2),
        size: size,
      );
    default:
      return FaIcon(FontAwesomeIcons.globe, color: Colors.white, size: size);
  }
}

Widget _whiteIcon(String provider, {double size = 20}) {
  switch (provider.toLowerCase()) {
    case 'instagram':
      return FaIcon(
        FontAwesomeIcons.instagram,
        color: Colors.white,
        size: size,
      );
    case 'facebook':
      return FaIcon(FontAwesomeIcons.facebook, color: Colors.white, size: size);
    case 'tiktok':
      return FaIcon(FontAwesomeIcons.tiktok, color: Colors.white, size: size);
    case 'linkedin':
      return FaIcon(FontAwesomeIcons.linkedin, color: Colors.white, size: size);
    case 'x':
    case 'twitter':
      return FaIcon(FontAwesomeIcons.xTwitter, color: Colors.white, size: size);
    default:
      return FaIcon(FontAwesomeIcons.globe, color: Colors.white, size: size);
  }
}

class _SocialMenuSource extends StatefulWidget {
  const _SocialMenuSource({
    required super.key,
    required this.watch,
    required this.builder,
  });
  final Stream<List<String>> Function() watch;
  final Widget Function(List<String>, Stream<List<String>>) builder;

  @override
  State<_SocialMenuSource> createState() => _SocialMenuSourceState();
}

class _SocialMenuSourceState extends State<_SocialMenuSource> {
  final _updates = StreamController<List<String>>.broadcast();
  late final StreamSubscription<List<String>> _subscription;
  List<String> _links = const [];

  @override
  void initState() {
    super.initState();
    _subscription = widget.watch().listen(
      _update,
      onError: (Object _) => _update(const []),
    );
  }

  void _update(List<String> links) {
    if (!mounted || _updates.isClosed) return;
    _updates.add(links);
    setState(() => _links = links);
  }

  @override
  void dispose() {
    unawaited(_subscription.cancel());
    unawaited(_updates.close());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.builder(
    _links,
    Stream.multi((listener) {
      if (_updates.isClosed) {
        listener.close();
        return;
      }
      final subscription = _updates.stream.listen(
        listener.addSync,
        onDone: listener.closeSync,
      );
      listener.onCancel = subscription.cancel;
      listener.addSync(_links);
    }),
  );
}
