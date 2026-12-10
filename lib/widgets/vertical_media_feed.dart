import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../web/web_helpers.dart' as web;

class VerticalMediaFeed extends StatelessWidget {
  const VerticalMediaFeed({
    super.key,
    required this.controller,
    required this.itemCount,
    required this.itemBuilder,
    this.onPageChanged,
    this.pageSnapping = true,
    this.allowImplicitScrolling = false,
    this.dragStartBehavior = DragStartBehavior.start,
    this.physics,
    this.scrollBehavior,
  });
  final PageController controller;
  final int itemCount;
  final IndexedWidgetBuilder itemBuilder;
  final ValueChanged<int>? onPageChanged;
  final bool pageSnapping;
  final bool allowImplicitScrolling;
  final DragStartBehavior dragStartBehavior;
  final ScrollPhysics? physics;
  final ScrollBehavior? scrollBehavior;
  @override
  Widget build(BuildContext context) => PageView.builder(
    controller: controller,
    scrollDirection: Axis.vertical,
    pageSnapping: pageSnapping,
    allowImplicitScrolling: allowImplicitScrolling,
    dragStartBehavior: dragStartBehavior,
    itemCount: itemCount,
    itemBuilder: itemBuilder,
    onPageChanged: onPageChanged,
    physics: physics,
    scrollBehavior: scrollBehavior,
  );

  static ScrollBehavior avatarScrolling(BuildContext context) =>
      ScrollConfiguration.of(context).copyWith(
        dragDevices: {
          ...ScrollConfiguration.of(context).dragDevices,
          PointerDeviceKind.mouse,
        },
        scrollbars: false,
      );
}

/// A drag follows the pointer. The active avatar changes only when its whole
/// page has settled. A wheel burst uses the same drag and snap as touch.
class AvatarMediaPages extends StatefulWidget {
  const AvatarMediaPages({
    super.key,
    required this.controller,
    required this.index,
    required this.itemCount,
    required this.itemBuilder,
    required this.onSettled,
    this.onVisiblePageChanged,
    this.scrollable = true,
    this.awaitingNextPage = false,
    this.takeStartupSteps,
  });

  final PageController controller;
  final int index;
  final int itemCount;
  final IndexedWidgetBuilder itemBuilder;
  final ValueChanged<int> onSettled;
  final ValueChanged<int>? onVisiblePageChanged;
  final bool scrollable;
  final bool awaitingNextPage;
  final List<int>? Function()? takeStartupSteps;

  @override
  State<AvatarMediaPages> createState() => _AvatarMediaPagesState();
}

class _AvatarMediaPagesState extends State<AvatarMediaPages>
    with SingleTickerProviderStateMixin {
  final _swipe = _AvatarSwipe();
  Drag? _wheelDrag;
  Timer? _wheelEnd;
  late final AnimationController _motion;

  @override
  void initState() {
    super.initState();
    _motion = AnimationController.unbounded(vsync: this)
      ..addListener(_advanceWheel);
  }

  final _startupSteps = <int>[];

  void _beginDrag(double pixels, int currentIndex) {
    var origin = _swipe.destination ?? currentIndex;
    for (final step in _startupSteps) {
      origin = (origin + step).clamp(0, widget.itemCount - 1);
    }
    _startupSteps.clear();
    _swipe.begin(pixels, origin);
  }

  bool _playStartupStep() {
    final controller = widget.controller;
    final page = controller.page;
    if (page == null || widget.itemCount == 0) return false;
    final current = page.round();
    while (_startupSteps.isNotEmpty) {
      if (_startupSteps.first > 0 &&
          current == widget.itemCount - 1 &&
          widget.awaitingNextPage) {
        return false;
      }
      final next = (current + _startupSteps.removeAt(0)).clamp(
        0,
        widget.itemCount - 1,
      );
      if (current == next) continue;
      _swipe.destination = next;
      controller.animateToPage(
        next,
        duration: const Duration(milliseconds: 220),
        curve: Curves.easeOutCubic,
      );
      return true;
    }
    return false;
  }

  double _wheelDistance = 0;
  double _applied = 0;
  static const _wheelGap = Duration(milliseconds: 90);
  static const _wheelThreshold = 24.0;

  void _advanceWheel() {
    final delta = _applied - _motion.value;
    _applied = _motion.value;
    if (delta != 0) {
      _wheelDrag?.update(
        DragUpdateDetails(
          globalPosition: Offset.zero,
          delta: Offset(0, delta),
          primaryDelta: delta,
        ),
      );
    }
  }

  void _clearWheel() {
    _wheelEnd?.cancel();
    _motion.stop();
    _wheelDrag = null;
  }

  void _finishWheel() {
    final drag = _wheelDrag;
    if (drag == null) return;
    if (widget.itemCount == 0) {
      drag.cancel();
      return;
    }
    final base = _swipe.origin ?? widget.index;
    final step = _wheelDistance.abs() >= _wheelThreshold
        ? _wheelDistance.sign.toInt()
        : 0;
    final next = (base + step).clamp(0, widget.itemCount - 1);
    if (step > 0 &&
        next == base &&
        widget.awaitingNextPage &&
        _startupSteps.isEmpty) {
      _startupSteps.add(1);
    }
    _swipe.destination = next;
    _swipe.released = true;
    _swipe.wheelRelease = true;
    final speed = -_motion.velocity;
    drag.end(
      DragEndDetails(
        velocity: Velocity(pixelsPerSecond: Offset(0, speed)),
        primaryVelocity: speed,
      ),
    );
  }

  void _wheel(PointerScrollEvent event) {
    final controller = widget.controller;
    if (controller.positions.length != 1 || widget.itemCount == 0) return;
    final position = controller.position;
    final delta = event.scrollDelta.dy;
    final phase = web.avatarWheelPhase(event.timeStamp);
    if (phase == 'momentum') {
      _finishWheel();
      return;
    }
    if (_wheelDrag != null && phase == 'start') _finishWheel();
    if (_wheelDrag == null) {
      _wheelDistance = 0;
      _applied = _motion.value = position.pixels;
      // A drag that interrupts a glide can continue the same scroll activity.
      // In that case Flutter emits no new ScrollStartNotification.
      if (position.isScrollingNotifier.value) {
        _beginDrag(position.pixels, controller.page?.round() ?? widget.index);
      }
      _wheelDrag = position.drag(
        DragStartDetails(globalPosition: event.position, kind: event.kind),
        _clearWheel,
      );
    }
    _wheelDistance += delta;
    final base = _swipe.origin ?? widget.index;
    final height = position.viewportDimension;
    final target = (_swipe.startPixels + _wheelDistance)
        .clamp(
          math.min(
            _swipe.startPixels,
            math.max(position.minScrollExtent, (base - 1) * height),
          ),
          math.max(
            _swipe.startPixels,
            math.min(position.maxScrollExtent, (base + 1) * height),
          ),
        )
        .toDouble();
    // Precision scrolling tracks the actual displacement until the burst ends.
    // Large mouse-wheel deltas ease to that displacement instead of jumping.
    if (delta.abs() <= 96) {
      _motion.stop();
      _motion.value = target;
    } else {
      _motion.animateTo(
        target,
        duration: const Duration(milliseconds: 120),
        curve: Curves.easeOutCubic,
      );
    }
    _wheelEnd?.cancel();
    _wheelEnd = Timer(_wheelGap, _finishWheel);
  }

  bool _onScroll(ScrollNotification event) {
    if (event.depth != 0 || event.metrics.axis != Axis.vertical) return false;
    if (event is ScrollStartNotification && event.dragDetails != null) {
      _beginDrag(
        event.metrics.pixels,
        widget.controller.page?.round() ?? widget.index,
      );
    }
    if (event is ScrollUpdateNotification &&
        event.dragDetails != null &&
        (event.scrollDelta ?? 0) != 0) {
      _swipe.lastDelta = event.scrollDelta!;
    }
    if (event is OverscrollNotification &&
        event.dragDetails != null &&
        _wheelDrag == null &&
        widget.awaitingNextPage &&
        event.overscroll > 0 &&
        event.metrics.extentAfter == 0) {
      _swipe.trailingOverscroll += event.overscroll;
    }
    if (event is ScrollEndNotification) {
      final page = (event.metrics as PageMetrics).page;
      if (page == null) return false;
      if (widget.awaitingNextPage &&
          _swipe.trailingOverscroll >= 32 &&
          _startupSteps.isEmpty &&
          page == widget.itemCount - 1) {
        _startupSteps.add(1);
      }
      _swipe.end(page);
      final target = page.round();
      if ((page - target).abs() < 0.0001 &&
          (target != widget.index || _startupSteps.isNotEmpty)) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted ||
              widget.controller.positions.length != 1 ||
              widget.controller.position.isScrollingNotifier.value ||
              ((widget.controller.page ?? -1) - target).abs() >= 0.0001 ||
              target < 0 ||
              target >= widget.itemCount) {
            return;
          }
          if (_startupSteps.isNotEmpty && _playStartupStep()) return;
          if (target != widget.index) widget.onSettled(target);
        });
        WidgetsBinding.instance.ensureVisualUpdate();
      }
    }
    return false;
  }

  @override
  void dispose() {
    _wheelDrag?.cancel();
    _wheelEnd?.cancel();
    _motion.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if ((widget.takeStartupSteps != null || _startupSteps.isNotEmpty) &&
        widget.scrollable) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted || widget.controller.positions.length != 1) return;
        final steps = widget.takeStartupSteps?.call();
        if (steps != null) _startupSteps.addAll(steps);
        if (_startupSteps.isEmpty) return;
        if (!widget.controller.position.isScrollingNotifier.value) {
          _playStartupStep();
        }
      });
    }
    return NotificationListener<ScrollNotification>(
      onNotification: _onScroll,
      child: Stack(
        fit: StackFit.expand,
        children: [
          VerticalMediaFeed(
            controller: widget.controller,
            onPageChanged: widget.onVisiblePageChanged,
            itemCount: widget.itemCount,
            scrollBehavior: VerticalMediaFeed.avatarScrolling(context),
            dragStartBehavior: DragStartBehavior.down,
            // Lay out the adjacent media before a forward or backward gesture.
            allowImplicitScrolling: widget.scrollable,
            pageSnapping: false, // Avatar physics owns the release threshold.
            physics: widget.scrollable
                ? _AvatarPagePhysics(
                    swipe: _swipe,
                    isWheel: () => _wheelDrag != null,
                    onTrailingStep: () {
                      if (widget.awaitingNextPage && _startupSteps.isEmpty) {
                        _startupSteps.add(1);
                      }
                    },
                    parent: const ClampingScrollPhysics(),
                  )
                : const NeverScrollableScrollPhysics(),
            itemBuilder: widget.itemBuilder,
          ),
          // PageView ignores hits on its children during motion. Keep receiving
          // wheel momentum here, including packets arriving between two pages.
          Listener(
            behavior: HitTestBehavior.translucent,
            onPointerSignal: (event) {
              if (widget.scrollable &&
                  event is PointerScrollEvent &&
                  !HardwareKeyboard.instance.isControlPressed &&
                  event.scrollDelta.dy.abs() > event.scrollDelta.dx.abs()) {
                GestureBinding.instance.pointerSignalResolver.register(
                  event,
                  (_) => _wheel(event),
                );
              }
            },
          ),
        ],
      ),
    );
  }
}

// A second drag can interrupt the first glide before even half a page has
// moved. Its distance starts at the actual pixels under the finger, while
// its one-page step starts at the destination of the preceding release.
class _AvatarSwipe {
  int? origin, destination;
  double startPixels = 0, lastDelta = 0, trailingOverscroll = 0;
  bool released = false, wheelRelease = false;

  void begin(double pixels, int currentIndex) {
    origin = currentIndex;
    startPixels = pixels;
    lastDelta = 0;
    trailingOverscroll = 0;
    released = false;
    wheelRelease = false;
  }

  void end(double page) {
    trailingOverscroll = 0;
    origin = null;
    if (destination != null && (page - destination!).abs() < 0.0001) {
      destination = null;
    }
  }

  int? release(
    ScrollMetrics position,
    double velocity,
    double threshold,
    double minVelocity,
    VoidCallback onTrailingStep,
  ) {
    if (origin case final base? when !released) {
      final distance = position.pixels - startPixels;
      final far = distance.abs() >= position.viewportDimension / 2;
      final deliberate =
          distance.abs() >= threshold && distance * lastDelta > 0;
      final flick = velocity.abs() >= minVelocity && distance * velocity > 0;
      final step = far || deliberate || flick ? distance.sign.toInt() : 0;
      final lastPage = (position.maxScrollExtent / position.viewportDimension)
          .round();
      if (step > 0 && base == lastPage) onTrailingStep();
      destination = (base + step).clamp(0, lastPage);
      released = true;
    }
    return destination;
  }
}

class _AvatarPagePhysics extends PageScrollPhysics {
  const _AvatarPagePhysics({
    required this.swipe,
    required this.isWheel,
    required this.onTrailingStep,
    super.parent,
  });
  final _AvatarSwipe swipe;
  final bool Function() isWheel;
  final VoidCallback onTrailingStep;

  @override
  _AvatarPagePhysics applyTo(ScrollPhysics? ancestor) => _AvatarPagePhysics(
    swipe: swipe,
    isWheel: isWheel,
    onTrailingStep: onTrailingStep,
    parent: buildParent(ancestor),
  );

  @override
  Simulation? createBallisticSimulation(
    ScrollMetrics position,
    double velocity,
  ) {
    if (position.viewportDimension <= 0 || !position.maxScrollExtent.isFinite) {
      return super.createBallisticSimulation(position, velocity);
    }
    final page = swipe.release(
      position,
      velocity,
      isWheel() ? 24 : 32,
      minFlingVelocity,
      onTrailingStep,
    );
    if (page == null) {
      return super.createBallisticSimulation(position, velocity);
    }
    final target = (page * position.viewportDimension).clamp(
      position.minScrollExtent,
      position.maxScrollExtent,
    );
    final remaining = target - position.pixels;
    if (remaining == 0) return null;
    // Finish promptly even after a slow release. A second gesture can take
    // over at the exact current pixel throughout this glide.
    final pages = remaining.abs() / position.viewportDimension;
    if (swipe.wheelRelease) {
      // Wheel packets carry distance but no release velocity. Ease out from
      // the actual release pixel, so another short stroke can take over.
      final seconds = (0.095 + 0.045 * pages).clamp(0.10, 0.18);
      return _AvatarGlide(
        position.pixels,
        target,
        2 * remaining / seconds,
        seconds,
      );
    }
    final seconds = (0.12 + 0.18 * pages).clamp(0.13, 0.55);
    return _AvatarGlide(position.pixels, target, velocity, seconds);
  }

  @override
  double applyBoundaryConditions(ScrollMetrics position, double value) {
    final start = swipe.origin;
    if (start != null) {
      final height = position.viewportDimension;
      final low = math.min(
        position.pixels,
        math.min((start - 1) * height, swipe.startPixels - height),
      );
      final high = math.max(
        position.pixels,
        math.max((start + 1) * height, swipe.startPixels + height),
      );
      if (value < low) return value - low;
      if (value > high) return value - high;
    }
    return super.applyBoundaryConditions(position, value);
  }
}

// A cubic Hermite glide ending at rest. Limiting the initial tangent keeps
// the curve monotone, including when a second swipe reverses the direction.
class _AvatarGlide extends Simulation {
  _AvatarGlide(this.start, this.target, double velocity, this.seconds)
    : slope = (velocity * seconds / (target - start)).clamp(0.0, 3.0);

  final double start, target, seconds, slope;

  @override
  double x(double time) {
    if (time >= seconds) return target;
    final t = time / seconds;
    final fraction = t * (slope + t * (3 - 2 * slope + t * (slope - 2)));
    return start + (target - start) * fraction;
  }

  @override
  double dx(double time) {
    if (time >= seconds) return 0;
    final t = time / seconds;
    return (target - start) /
        seconds *
        (slope + t * (6 - 4 * slope + 3 * t * (slope - 2)));
  }

  @override
  bool isDone(double time) => time >= seconds;
}

/// Keep one authorized avatar open until the swipe settles on another favorite.
/// The swiped-in page can show its confirmed public hero during the gesture.
class FavoriteMediaPages extends StatefulWidget {
  const FavoriteMediaPages({
    super.key,
    required this.ids,
    required this.index,
    required this.child,
    required this.portrait,
    this.preview,
    this.takeStartupSteps,
    required this.onSelected,
    this.onVisibleChanged,
  });
  final List<int>? Function()? takeStartupSteps;
  final List<String> ids;
  final int index;
  final Widget child;
  final String? Function(String) portrait;
  final Widget? Function(String)? preview;
  final ValueChanged<String> onSelected;
  final ValueChanged<String>? onVisibleChanged;

  @override
  State<FavoriteMediaPages> createState() => _FavoriteMediaPagesState();
}

class _FavoriteMediaPagesState extends State<FavoriteMediaPages> {
  late final controller = PageController(
    initialPage: widget.index,
    keepPage: false,
  );
  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AvatarMediaPages(
    controller: controller,
    itemCount: widget.ids.length,
    index: widget.index,
    takeStartupSteps: widget.takeStartupSteps,
    onSettled: (index) => widget.onSelected(widget.ids[index]),
    onVisiblePageChanged: (index) =>
        widget.onVisibleChanged?.call(widget.ids[index]),
    itemBuilder: (_, i) {
      if (i == widget.index) return widget.child;
      final preview = widget.preview?.call(widget.ids[i]);
      if (preview != null) return preview;
      final url = widget.portrait(widget.ids[i]);
      return ColoredBox(
        color: Colors.black,
        child: url == null
            ? null
            : Image.network(
                url,
                fit: BoxFit.cover,
                errorBuilder: (_, _, _) => const SizedBox.expand(),
              ),
      );
    },
  );
}
