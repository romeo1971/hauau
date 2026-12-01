import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../web/web_helpers.dart' as web;

class HomeTabBar extends StatelessWidget {
  const HomeTabBar({super.key, required this.selected, required this.onSelect});

  static const routes = ['/home', '/avatar-list', '/favorites', '/moments'];
  static const _items = [
    ('navigation.home', Icons.home, Icons.home_outlined),
    ('avatars.title', Icons.people, Icons.people_outline),
    ('navigation.favorites', Icons.favorite, Icons.favorite_border),
    ('navigation.moments', Icons.bookmarks, Icons.bookmarks_outlined),
  ];
  final int selected;
  final ValueChanged<int> onSelect;

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    return SafeArea(
      top: false,
      child: SizedBox(
        height: 64,
        child: kIsWeb
            ? web.BrowserNavigationBar(
                active: ModalRoute.isCurrentOf(context) == true,
                selected: selected,
                direction: Directionality.of(context),
                labels: {for (final item in _items) item.$1: loc.t(item.$1)},
                onSelect: onSelect,
              )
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
                    for (final (index, item) in _items.indexed)
                      Expanded(
                        child: Semantics(
                          button: true,
                          selected: selected == index,
                          child: InkWell(
                            onTap: () => onSelect(index),
                            child: Align(
                              alignment: Alignment.topCenter,
                              child: Padding(
                                padding: const EdgeInsets.only(top: 6),
                                child: Column(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Icon(
                                      selected == index ? item.$2 : item.$3,
                                      color: selected == index
                                          ? Colors.white
                                          : Colors.grey.shade400,
                                      size: 20,
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      loc.t(item.$1),
                                      style: TextStyle(
                                        fontSize: 8,
                                        color: Colors.white.withValues(
                                          alpha: selected == index ? 1 : .5,
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
      ),
    );
  }
}
