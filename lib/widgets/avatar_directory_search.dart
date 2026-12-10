import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models/avatar_data.dart';
import '../screens/private_avatar_screen.dart';
import '../services/localization_service.dart';
import '../services/public_avatar_service.dart';
import 'avatar_bookmark.dart';

class AvatarDirectorySearch extends StatefulWidget {
  const AvatarDirectorySearch({
    super.key,
    required this.favorites,
    required this.toggleFavorite,
    required this.onClose,
    required this.onSelect,
  });
  final AvatarFavorites favorites;
  final Future<void> Function(String) toggleFavorite;
  final VoidCallback onClose;
  final ValueChanged<String> onSelect;
  @override
  State<AvatarDirectorySearch> createState() => _AvatarDirectorySearchState();
}

class _AvatarDirectorySearchState extends State<AvatarDirectorySearch> {
  final _query = TextEditingController();
  String _term = '';
  PublicAvatarPages? _pages;
  Future<List<dynamic>>? _private;

  void _search(String value) {
    final term = value.trim().toLowerCase();
    setState(() {
      _term = term;
      _pages = term.isEmpty ? null : PublicAvatarService.searchNames(term);
      final uid = FirebaseAuth.instance.currentUser?.uid;
      _private =
          term.isEmpty ||
              FirebaseAuth.instance.currentUser?.isAnonymous != false
          ? null
          : Future.delayed(const Duration(milliseconds: 300), () async {
              if (!mounted ||
                  _query.text != value ||
                  FirebaseAuth.instance.currentUser?.uid != uid)
                return <dynamic>[];
              final response = await avatarAccess('', 'search', {
                'name': value.trim(),
              });
              return response['items'] as List;
            });
    });
  }

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final pages = _pages;
    return SafeArea(
      child: Align(
        alignment: Alignment.topCenter,
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxWidth: 430,
            maxHeight: MediaQuery.sizeOf(context).height * .55,
          ),
          child: Material(
            color: Colors.black.withValues(alpha: .78),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  children: [
                    BackButton(color: Colors.white, onPressed: widget.onClose),
                    Expanded(
                      child: TextField(
                        controller: _query,
                        autofocus: true,
                        onChanged: _search,
                        textInputAction: TextInputAction.search,
                        decoration: InputDecoration(
                          hintText: loc.t('avatars.searchHint'),
                          border: InputBorder.none,
                        ),
                      ),
                    ),
                    if (_term.isNotEmpty)
                      IconButton(
                        icon: const Icon(Icons.clear),
                        tooltip: MaterialLocalizations.of(
                          context,
                        ).deleteButtonTooltip,
                        onPressed: () {
                          _query.clear();
                          _search('');
                        },
                      ),
                  ],
                ),
                if (_private != null)
                  Flexible(
                    child: FutureBuilder<List<dynamic>>(
                      key: ValueKey(_query.text),
                      future: _private,
                      builder: (context, snapshot) => ListView(
                        shrinkWrap: true,
                        children: [
                          for (final hit in snapshot.data ?? const [])
                            ListTile(
                              dense: true,
                              leading: const Icon(Icons.lock_outline),
                              title: Text(hit['name']),
                              onTap: () => widget.onSelect(hit['id']),
                            ),
                        ],
                      ),
                    ),
                  ),
                if (pages != null)
                  Flexible(
                    child: StreamBuilder<List<AvatarData>?>(
                      key: ValueKey(_term),
                      stream: pages.results,
                      builder: (context, snap) {
                        if (snap.hasError) {
                          return IconButton(
                            onPressed: pages.retry,
                            tooltip: MaterialLocalizations.of(
                              context,
                            ).refreshIndicatorSemanticLabel,
                            icon: const Icon(Icons.refresh),
                          );
                        }
                        if (!snap.hasData) {
                          return const LinearProgressIndicator();
                        }
                        final avatars = snap.data!;
                        if (avatars.isEmpty && !pages.hasMore) {
                          return Padding(
                            padding: const EdgeInsets.all(16),
                            child: Text(loc.t('campaignAdmin.artist.empty')),
                          );
                        }
                        return ListView.builder(
                          shrinkWrap: true,
                          itemCount: avatars.length + (pages.hasMore ? 1 : 0),
                          itemBuilder: (context, index) {
                            if (index == avatars.length) {
                              return TextButton.icon(
                                onPressed: pages.loadMore,
                                icon: const Icon(Icons.expand_more),
                                label: Text(
                                  MaterialLocalizations.of(
                                    context,
                                  ).nextPageTooltip,
                                ),
                              );
                            }
                            final avatar = avatars[index];
                            final photo = avatar.setupPhotoUrl;
                            return ListTile(
                              leading: CircleAvatar(
                                backgroundImage: photo == null
                                    ? null
                                    : NetworkImage(photo),
                                child: photo == null
                                    ? const Icon(Icons.person)
                                    : null,
                              ),
                              title: Text(avatar.displayName),
                              subtitle: avatar.role == null
                                  ? null
                                  : Text(avatar.role!),
                              trailing: AvatarFavoriteButton(
                                id: avatar.id,
                                favorites: widget.favorites,
                                signedIn:
                                    FirebaseAuth
                                        .instance
                                        .currentUser
                                        ?.isAnonymous ==
                                    false,
                                onPressed: () =>
                                    widget.toggleFavorite(avatar.id),
                              ),
                              onTap: () => widget.onSelect(avatar.id),
                            );
                          },
                        );
                      },
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
