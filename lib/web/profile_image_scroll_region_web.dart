import 'package:flutter/widgets.dart';
import 'package:web/web.dart' as web;

Widget profileImageScrollRegion(Widget child) => _ImageScrollRegion(child);

class _ImageScrollRegion extends StatefulWidget {
  const _ImageScrollRegion(this.child);
  final Widget child;

  @override
  State<_ImageScrollRegion> createState() => _ImageScrollRegionState();
}

class _ImageScrollRegionState extends State<_ImageScrollRegion> {
  static final _owners = <_ImageScrollRegionState>{};
  bool _current = false;
  bool _hovered = false;

  void _updateBoundary() {
    // Touchscreens need the boundary before a finger lands. Trackpads have
    // a hover position, so history swipes can remain available off the strip.
    final touch = web.window.matchMedia('(any-pointer: coarse)').matches;
    if (_current && (_hovered || touch)) {
      _owners.add(this);
    } else {
      _owners.remove(this);
    }
    web.document.documentElement?.classList.toggle(
      'hauau-image-scroll',
      _owners.isNotEmpty,
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _current = ModalRoute.isCurrentOf(context) ?? true;
    _updateBoundary();
  }

  @override
  void dispose() {
    _current = false;
    _updateBoundary();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => MouseRegion(
    onEnter: (_) {
      _hovered = true;
      _updateBoundary();
    },
    onExit: (_) {
      _hovered = false;
      _updateBoundary();
    },
    child: widget.child,
  );
}
