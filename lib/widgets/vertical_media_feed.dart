import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../web/web_helpers.dart' as web;

const avatarPhotoShade = Positioned.fill(
  child: IgnorePointer(
    child: FractionallySizedBox(
      alignment: Alignment.bottomCenter,
      heightFactor: .66,
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.bottomCenter,
            end: Alignment.topCenter,
            stops: [0, .52, 1],
            colors: [Color(0xF0000000), Color(0x66000000), Colors.transparent],
          ),
        ),
      ),
    ),
  ),
);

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
    this.onCommittedPage,
    this.scrollable = true,
    this.awaitingNextPage = false,
    this.awaitingPreviousPage = false,
    this.takeStartupSteps,
    this.canReplayStartupStep,
  });

  final PageController controller;
  final int index;
  final int itemCount;
  final IndexedWidgetBuilder itemBuilder;
  final ValueChanged<int> onSettled;
  final ValueChanged<int>? onVisiblePageChanged;
  final ValueChanged<int>? onCommittedPage;
  final bool scrollable;
  final bool awaitingNextPage, awaitingPreviousPage;
  final List<int>? Function()? takeStartupSteps;
  final bool Function(int from, int to)? canReplayStartupStep;

  @override
  State<AvatarMediaPages> createState() => AvatarMediaPagesState();
}

class AvatarMediaPagesState extends State<AvatarMediaPages>
    with SingleTickerProviderStateMixin {
  late final _swipe = _AvatarSwipe(_reportCommittedPage);
  int? _reportedPage;
  void _reportCommittedPage(int target) {
    if (widget.onCommittedPage == null ||
        _reportedPage == target ||
        widget.controller.positions.length != 1 ||
        widget.controller.page?.round() != target) {
      return;
    }
    _reportedPage = target;
    widget.onCommittedPage!(target);
  }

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
  int _alignment = 0;
  final _pointers = <int>{};

  // An explicit selection or an inserted predecessor changes the meaning
  // of page numbers. A glide from the old order must not snap back to it.
  void alignToPage(int index, {bool keepSteps = false}) {
    final controller = widget.controller;
    if (controller.positions.length != 1 ||
        index < 0 ||
        index >= widget.itemCount) {
      return;
    }
    ++_alignment;
    if (!keepSteps) _startupSteps.clear();
    _reportedPage = null;
    _clearWheel();
    _swipe.reset();
    if (!controller.position.hasContentDimensions ||
        controller.position.isScrollingNotifier.value ||
        controller.page != index.toDouble()) {
      controller.jumpToPage(index);
    }
    _scheduleStartupStep();
  }

  void _beginDrag(double pixels, int currentIndex) {
    var origin = _swipe.destination ?? currentIndex;
    for (final step in _startupSteps) {
      origin = (origin + step).clamp(0, widget.itemCount - 1);
    }
    _startupSteps.clear();
    _swipe.begin(pixels, origin);
  }

  bool _awaitingEdge(int step, int index) =>
      (step > 0 && index == widget.itemCount - 1 && widget.awaitingNextPage) ||
      (step < 0 && index == 0 && widget.awaitingPreviousPage);

  void _keepEdgeStep(int step, int index) {
    if (_awaitingEdge(step, index) && _startupSteps.isEmpty) {
      _startupSteps.add(step);
    }
  }

  bool _playStartupStep() {
    final controller = widget.controller;
    final page = controller.page;
    if (page == null || widget.itemCount == 0) return false;
    final current = page.round();
    if (current < 0 || current >= widget.itemCount) return false;
    while (_startupSteps.isNotEmpty) {
      if (_awaitingEdge(_startupSteps.first, current)) return false;
      final next = (current + _startupSteps.first).clamp(
        0,
        widget.itemCount - 1,
      );
      if (current != next &&
          widget.canReplayStartupStep?.call(current, next) == false) {
        return false;
      }
      _startupSteps.removeAt(0);
      if (current == next) continue;
      _swipe.commit(next);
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
    if (next == base) _keepEdgeStep(step, base);
    _swipe.commit(next);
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
        ((widget.awaitingNextPage &&
                event.overscroll > 0 &&
                event.metrics.extentAfter == 0) ||
            (widget.awaitingPreviousPage &&
                event.overscroll < 0 &&
                event.metrics.extentBefore == 0))) {
      _swipe.boundaryOverscroll += event.overscroll;
    }
    if (event is ScrollEndNotification) {
      final page = (event.metrics as PageMetrics).page;
      if (page == null) return false;
      if (_swipe.boundaryOverscroll.abs() >= 32) {
        _keepEdgeStep(_swipe.boundaryOverscroll.sign.toInt(), page.round());
      }
      _swipe.end(page);
      final target = page.round();
      final alignment = _alignment;
      final destination = _swipe.destination;
      if (destination != null && _swipe.released) {
        // A relayout can stop a committed glide between two pages. Only
        // finish a genuinely idle release, never a hold or a new gesture.
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted || alignment != _alignment) return;
          final controller = widget.controller;
          if (_pointers.isNotEmpty ||
              _wheelDrag != null ||
              _swipe.destination != destination ||
              controller.positions.length != 1 ||
              !controller.position.hasContentDimensions ||
              controller.position.isScrollingNotifier.value ||
              controller.page != page) {
            return;
          }
          alignToPage(destination, keepSteps: true);
        });
        WidgetsBinding.instance.ensureVisualUpdate();
      }
      if ((page - target).abs() < 0.0001 &&
          (target != widget.index || _startupSteps.isNotEmpty)) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted ||
              alignment != _alignment ||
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

  bool _startupScheduled = false;

  void _scheduleStartupStep() {
    if (_startupScheduled ||
        !widget.scrollable ||
        (widget.takeStartupSteps == null && _startupSteps.isEmpty))
      return;
    _startupScheduled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _startupScheduled = false;
      if (!mounted || widget.controller.positions.length != 1) return;
      final position = widget.controller.position;
      // Inserting a predecessor renumbers the visible card before Home moves
      // the controller. Even a step already buffered at the edge needs its origin.
      if (widget.canReplayStartupStep != null &&
          (!position.hasContentDimensions ||
              widget.controller.page?.round() != widget.index)) {
        return;
      }
      final steps = widget.takeStartupSteps?.call();
      if (steps != null) _startupSteps.addAll(steps);
      if (_startupSteps.isNotEmpty && !position.isScrollingNotifier.value) {
        _playStartupStep();
      }
    });
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  @override
  Widget build(BuildContext context) {
    _scheduleStartupStep();
    return NotificationListener<ScrollNotification>(
      onNotification: _onScroll,
      child: Stack(
        fit: StackFit.expand,
        children: [
          VerticalMediaFeed(
            controller: widget.controller,
            onPageChanged: (page) {
              widget.onVisiblePageChanged?.call(page);
              if (widget.canReplayStartupStep != null && page == widget.index) {
                _scheduleStartupStep();
              }
              if (_swipe.destination == page) _reportCommittedPage(page);
            },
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
                    onEdgeStep: _keepEdgeStep,
                    parent: const ClampingScrollPhysics(),
                  )
                : const NeverScrollableScrollPhysics(),
            itemBuilder: widget.itemBuilder,
          ),
          // PageView ignores hits on its children during motion. Keep receiving
          // wheel momentum here, including packets arriving between two pages.
          Listener(
            behavior: HitTestBehavior.translucent,
            onPointerDown: (event) => _pointers.add(event.pointer),
            onPointerUp: (event) => _pointers.remove(event.pointer),
            onPointerCancel: (event) => _pointers.remove(event.pointer),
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
  _AvatarSwipe(this.onCommitted);
  final ValueChanged<int> onCommitted;
  int? origin, destination;
  void commit(int page) {
    destination = page;
    onCommitted(page);
  }

  double startPixels = 0, lastDelta = 0, boundaryOverscroll = 0;
  bool released = false, wheelRelease = false;

  void begin(double pixels, int currentIndex) {
    origin = currentIndex;
    destination = null;
    startPixels = pixels;
    lastDelta = 0;
    boundaryOverscroll = 0;
    released = false;
    wheelRelease = false;
  }

  void reset() {
    boundaryOverscroll = 0;
    origin = null;
    destination = null;
    released = false;
    wheelRelease = false;
  }

  void end(double page) {
    // An interrupted glide can stop on a different whole page, for example
    // after a live removal. Only a fractional stop can still need its target.
    if ((page - page.round()).abs() < 0.0001) {
      reset();
    } else {
      origin = null;
      boundaryOverscroll = 0;
    }
  }

  int? release(
    ScrollMetrics position,
    double velocity,
    double threshold,
    double minVelocity,
    void Function(int, int) onEdgeStep,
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
      if ((step > 0 && base == lastPage) || (step < 0 && base == 0)) {
        onEdgeStep(step, base);
      }
      commit((base + step).clamp(0, lastPage));
      released = true;
    }
    return destination;
  }
}

class _AvatarPagePhysics extends PageScrollPhysics {
  const _AvatarPagePhysics({
    required this.swipe,
    required this.isWheel,
    required this.onEdgeStep,
    super.parent,
  });
  final _AvatarSwipe swipe;
  final bool Function() isWheel;
  final void Function(int, int) onEdgeStep;

  @override
  _AvatarPagePhysics applyTo(ScrollPhysics? ancestor) => _AvatarPagePhysics(
    swipe: swipe,
    isWheel: isWheel,
    onEdgeStep: onEdgeStep,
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
      onEdgeStep,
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

/// A pending predecessor can move the selected card's page index; a pending
/// successor can still become the destination of the first forward swipe.
bool favoriteSwipeOrderPending(
  List<String> candidates,
  String current,
  List<String> confirmed,
) {
  final index = candidates.indexOf(current);
  if (index < 0) return false;
  final end = math.min(index + 2, candidates.length);
  if (confirmed.length < end) return true;
  for (var i = 0; i < end; i++) {
    if (confirmed[i] != candidates[i]) return true;
  }
  return false;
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
    this.onCommitted,
  });
  final List<int>? Function()? takeStartupSteps;
  final List<String> ids;
  final int index;
  final Widget child;
  final String? Function(String) portrait;
  final Widget? Function(String)? preview;
  final ValueChanged<String> onSelected;
  final ValueChanged<String>? onVisibleChanged;
  final ValueChanged<String>? onCommitted;

  @override
  State<FavoriteMediaPages> createState() => _FavoriteMediaPagesState();
}

class _FavoriteMediaPagesState extends State<FavoriteMediaPages> {
  late final controller = PageController(
    initialPage: widget.index,
    keepPage: false,
  );
  String? _committed;

  @override
  void dispose() {
    // Committing the URL can release the previous owner-profile query. Its
    // rebuild may remove this pager before it emits a ScrollEndNotification.
    final target = _committed;
    if (target != null) {
      final select = widget.onSelected;
      WidgetsBinding.instance.addPostFrameCallback((_) => select(target));
    }
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AvatarMediaPages(
    controller: controller,
    itemCount: widget.ids.length,
    index: widget.index,
    takeStartupSteps: widget.takeStartupSteps,
    onSettled: (index) {
      _committed = null;
      widget.onSelected(widget.ids[index]);
    },
    onCommittedPage: widget.onCommitted == null
        ? null
        : (index) {
            final target = widget.ids[index];
            _committed = index == widget.index ? null : target;
            widget.onCommitted!(target);
          },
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
            : Stack(
                fit: StackFit.expand,
                children: [
                  Image.network(
                    url,
                    fit: BoxFit.cover,
                    errorBuilder: (_, _, _) => const SizedBox.expand(),
                  ),
                  avatarPhotoShade,
                ],
              ),
      );
    },
  );
}
