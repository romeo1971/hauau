import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../web/web_helpers.dart' as web;

class HomeTabBar extends StatelessWidget {
  const HomeTabBar({
    super.key,
    required this.selected,
    required this.onSelect,
    this.onAdmin,
    this.adminIntro = false,
  });

  static const routes = ['/home', '/avatar-list', '/favorites', '/moments'];
  static const _items = [
    ('navigation.home', Icons.home, Icons.home_outlined),
    ('avatars.title', Icons.people, Icons.people_outline),
    ('navigation.favorites', Icons.star, Icons.star_border),
    ('navigation.moments', Icons.bookmarks, Icons.bookmarks_outlined),
  ];
  final int selected;
  final ValueChanged<int> onSelect;
  final VoidCallback? onAdmin;
  final bool adminIntro;

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final admin = onAdmin;
    // Keep the admin intro navigable independently of the browser's list
    // preview, which can hide its navigation before the first avatar exists.
    final browserTabs = kIsWeb && !(adminIntro && admin != null)
        ? web.BrowserNavigationBar(
            active: ModalRoute.isCurrentOf(context) == true,
            selected: selected,
            direction: Directionality.of(context),
            labels: {for (final item in _items) item.$1: loc.t(item.$1)},
            onSelect: onSelect,
          )
        : null;

    Widget button(String label, IconData icon, bool active, VoidCallback tap) {
      return Expanded(
        child: Semantics(
          button: true,
          selected: active,
          child: InkWell(
            onTap: tap,
            child: Align(
              alignment: Alignment.topCenter,
              child: Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      icon,
                      color: active ? Colors.white : Colors.grey.shade400,
                      size: 20,
                    ),
                    const SizedBox(height: 2),
                    Flexible(
                      child: Text(
                        loc.t(label),
                        textAlign: admin == null ? null : TextAlign.center,
                        maxLines: admin == null ? null : 2,
                        overflow: admin == null ? null : TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 8,
                          color: Colors.white.withValues(
                            alpha: active ? 1 : .5,
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
    }

    return SafeArea(
      top: false,
      child: SizedBox(
        height: 64,
        child: browserTabs != null && admin == null
            ? browserTabs
            : DecoratedBox(
                decoration: BoxDecoration(
                  color: Colors.black,
                  border: Border(
                    top: BorderSide(color: Colors.white.withValues(alpha: .1)),
                  ),
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceAround,
                  children: [
                    if (browserTabs != null)
                      Expanded(flex: _items.length, child: browserTabs)
                    else
                      for (final (index, item) in _items.indexed)
                        button(
                          item.$1,
                          selected == index ? item.$2 : item.$3,
                          selected == index,
                          () => onSelect(index),
                        ),
                    if (admin != null)
                      button(
                        'ghost.adminView',
                        Icons.admin_panel_settings,
                        false,
                        admin,
                      ),
                  ],
                ),
              ),
      ),
    );
  }
}
