import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/feed_hero_lookahead.dart'
    show feedHeroCardCount, firstRetainedHomePage;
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
    this.findChildIndexCallback,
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
  final int? Function(Key)? findChildIndexCallback;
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
    findChildIndexCallback: findChildIndexCallback,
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

/// While the visible Home preview is read-only, let the same pager receive
/// trackpad signals. Buttons, pointer drags and focus stay blocked.
class HomePreviewInput extends StatelessWidget {
  const HomePreviewInput({
    super.key,
    required this.locked,
    required this.previewPager,
    required this.child,
  });

  final bool locked;
  final AvatarMediaPagesState? Function()? previewPager;
  final Widget child;

  @override
  Widget build(BuildContext context) => Listener(
    onPointerSignal: locked && previewPager != null
        ? (event) => previewPager!()?._previewSignal(event)
        : null,
    child: AbsorbPointer(
      absorbing: locked,
      child: ExcludeFocus(excluding: locked, child: child),
    ),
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
    this.pageKey,
    this.takeStartupSteps,
    this.canReplayStartupStep,
    this.wheelTarget,
    this.wheelPhase = web.avatarWheelPhase,
    this.paintWheelNeighbors = false,
    this.homeWheelInput = false,
    this.nativeHomeScroll = false,
    this.atHomeEntry = false,
    this.waitingForWheelFile,
    this.cancelWheelPreview = web.cancelGuestWheel,
  }) : assert(!paintWheelNeighbors || pageKey != null);

  final PageController controller;
  final int index;
  final int itemCount;
  final IndexedWidgetBuilder itemBuilder;
  final ValueChanged<int> onSettled;
  final ValueChanged<int>? onVisiblePageChanged;
  final ValueChanged<int>? onCommittedPage;
  final bool scrollable;
  final bool awaitingNextPage, awaitingPreviousPage;
  final Key Function(int)? pageKey;
  final List<int>? Function()? takeStartupSteps;
  final bool Function(int from, int to)? canReplayStartupStep;
  final ({Object identity, bool ready})? Function(int from, int to)?
  wheelTarget;
  final String Function(Duration) wheelPhase;
  final bool paintWheelNeighbors;
  final bool homeWheelInput;
  final bool nativeHomeScroll;
  final bool atHomeEntry;
  bool get usesHomeGestures => homeWheelInput || paintWheelNeighbors;
  // Null for a gallery whose preview has not mounted yet.
  final bool? Function(int index)? waitingForWheelFile;
  final VoidCallback cancelWheelPreview;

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
  bool _homeMomentum = false;
  Duration? _homeWheelStart;
  Duration? _homePointerStart;
  bool _shortWheel = false;
  int _homeTail = 0;
  int _quietWheelPackets = 0;
  double _previousWheelDelta = 0;
  double _beforePreviousMagnitude = 0;
  Timer? _wheelEnd;
  late final AnimationController _motion;

  @override
  void initState() {
    super.initState();
    _motion = AnimationController.unbounded(vsync: this)
      ..addListener(_advanceWheel);
  }

  @override
  void didUpdateWidget(AvatarMediaPages oldWidget) {
    super.didUpdateWidget(oldWidget);
    final controller = widget.controller;
    if (oldWidget.nativeHomeScroll &&
        (!widget.nativeHomeScroll || oldWidget.controller != controller)) {
      _cancelHomeScroll();
    }
    final key = widget.pageKey;
    final moved = oldWidget.index != widget.index;
    final sameOrigin =
        moved &&
        key != null &&
        oldWidget.pageKey?.call(oldWidget.index) == key(widget.index);
    final painting = _paintingWheelPage;
    final next = painting == null
        ? -1
        : painting + widget.index - oldWidget.index;
    // A grant can insert another card before this pair during startup.
    // Keep the gesture and its original deadline only for the same two keys.
    final samePair =
        sameOrigin &&
        widget.paintWheelNeighbors &&
        _waitingFrame != null &&
        painting != null &&
        next >= 0 &&
        next < widget.itemCount &&
        oldWidget.pageKey?.call(painting) == key(next);
    if (!widget.scrollable ||
        widget.wheelTarget == null ||
        oldWidget.cancelWheelPreview != widget.cancelWheelPreview ||
        oldWidget.controller != widget.controller ||
        (moved && !samePair)) {
      _cancelWaitingWheel(previousCancel: oldWidget.cancelWheelPreview);
    } else if (samePair) {
      _paintingWheelPage = next;
    }
    if (!sameOrigin ||
        oldWidget.controller != controller ||
        controller.positions.length != 1) {
      return;
    }
    // A confirmed predecessor can renumber the same stationary card. Keep
    // it at the viewport origin in this layout, before the next paint.
    final position = controller.position;
    if (position.hasContentDimensions &&
        position.hasViewportDimension &&
        !position.isScrollingNotifier.value &&
        controller.page == oldWidget.index.toDouble()) {
      _renumberedPage = widget.index;
      _reportedPage = null;
      position.correctBy(
        (widget.index - oldWidget.index) *
            position.viewportDimension *
            controller.viewportFraction,
      );
    }
  }

  int? _renumberedPage;

  void _pageChanged(int page) {
    _renumberedPage = null;
    // A held Home drag can cross the midpoint repeatedly. Do not change
    // the saved selection or the actions until the user lets go.
    if (widget.nativeHomeScroll && _wheelDrag != null && !_swipe.released)
      return;
    widget.onVisiblePageChanged?.call(page);
    if (widget.canReplayStartupStep != null && page == widget.index) {
      _scheduleStartupStep();
    }
    if (_swipe.destination == page) _reportCommittedPage(page);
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
    if (!widget.usesHomeGestures) {
      for (final step in _startupSteps) {
        origin = (origin + step).clamp(0, widget.itemCount - 1);
      }
    }
    _startupSteps.clear();
    _swipe.begin(pixels, origin);
    _swipe.blockPrevious = widget.atHomeEntry && origin == widget.index;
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
    if (_waitingDeadline != null) return true;
    final controller = widget.controller;
    final page = controller.page;
    if (page == null || widget.itemCount == 0) return false;
    final current = page.round();
    if (current < 0 || current >= widget.itemCount) return false;
    // A Home grant belongs to the current pair. Let onSettled rebuild
    // wheelTarget for the newly selected card before checking the next one.
    if (widget.paintWheelNeighbors && current != widget.index) return false;
    while (_startupSteps.isNotEmpty) {
      if (widget.atHomeEntry &&
          current == widget.index &&
          _startupSteps.first < 0) {
        _startupSteps.removeAt(0);
        continue;
      }
      if (_awaitingEdge(_startupSteps.first, current)) return false;
      final next = (current + _startupSteps.first).clamp(
        0,
        widget.itemCount - 1,
      );
      // A captured Home wheel step has no live pointer event. Prime its
      // public video exactly as a wheel event after the handoff would.
      final preview =
          current != next &&
              current == widget.index &&
              (widget.paintWheelNeighbors ||
                  widget.canReplayStartupStep != null)
          ? widget.wheelTarget?.call(current, next)
          : null;
      if (preview == null &&
          current != next &&
          widget.canReplayStartupStep?.call(current, next) == false) {
        return false;
      }
      _startupSteps.removeAt(0);
      if (current == next) continue;
      if (preview != null && !preview.ready && !widget.nativeHomeScroll) {
        _waitForWheelFrame(null, next, preview.identity);
      } else {
        _animateStartupStep(next);
      }
      return true;
    }
    return false;
  }

  void _animateStartupStep(int next) {
    // A captured Home gesture can resume after a slow frame. Ease only
    // this replay and released swipes, never live precision movement.
    final position = widget.controller.position;
    if (widget.usesHomeGestures &&
        position is ScrollPositionWithSingleContext) {
      _swipe.begin(position.pixels, widget.index);
      _swipe.commit(next);
      _swipe.released = true;
      _swipe.wheelRelease = true;
      _swipe.startupReplay = true;
      position.goBallistic(0);
      return;
    }
    _swipe.commit(next);
    widget.controller.animateToPage(
      next,
      duration: const Duration(milliseconds: 220),
      curve: Curves.easeOutCubic,
    );
  }

  double _wheelDistance = 0;
  double _applied = 0;
  static const _wheelGap = Duration(milliseconds: 90);
  static const _wheelThreshold = 24.0;
  static const _shortGesture = Duration(milliseconds: 140);
  static const _wheelReleaseDelay = Duration(milliseconds: 60);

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
    _cancelWaitingWheel();
    _wheelEnd?.cancel();
    _motion.stop();
    _wheelDrag = null;
    _homeMomentum = false;
    _homeWheelStart = null;
    _shortWheel = false;
    _homeTail = 0;
    _quietWheelPackets = 0;
    _previousWheelDelta = _beforePreviousMagnitude = 0;
  }

  void _finishWheel() {
    final drag = _wheelDrag;
    if (drag == null) return;
    if (widget.itemCount == 0) {
      drag.cancel();
      return;
    }
    final base = _swipe.origin ?? widget.index;
    if (widget.usesHomeGestures) {
      final position = widget.controller.position;
      final offset = position.pixels - base * position.viewportDimension;
      // A quick impulse needs a direction only. For a held drag the
      // visible fraction at release decides, even after a fast reversal.
      final step = _shortWheel && _wheelDistance * _swipe.lastDelta >= 0
          ? _wheelDistance.sign.toInt()
          : offset.abs() >= position.viewportDimension / 2
          ? offset.sign.toInt()
          : 0;
      final next = (base + step).clamp(
        _swipe.blockPrevious ? base : 0,
        widget.itemCount - 1,
      );
      if (next == base && step != 0) _keepEdgeStep(step, base);
      _swipe.commit(next);
      _swipe.released = true;
      _swipe.wheelRelease = true;
      if (widget.nativeHomeScroll && widget.controller.page?.round() == next) {
        _pageChanged(next);
      }
      drag.end(DragEndDetails(primaryVelocity: 0));
      return;
    }
    final step = _wheelDistance.abs() >= _wheelThreshold
        ? _wheelDistance.sign.toInt()
        : 0;
    final next = (base + step).clamp(
      _swipe.blockPrevious ? base : 0,
      widget.itemCount - 1,
    );
    if (next == base) _keepEdgeStep(step, base);
    if (widget.wheelTarget != null && next == widget.index) {
      widget.cancelWheelPreview();
    }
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

  // Keep the playing page stationary while its direct neighbor decodes.
  // Retain one wheel burst, never a queue of stale page numbers.
  int? _waitingFrame;
  Timer? _waitingDeadline;
  Timer? _galleryDeadline;
  Duration _lastWheelPacket = Duration.zero;
  double _waitingDistance = 0;
  int? _paintingWheelPage;
  PageController? _paintingController;
  final _wheelPageKeys = <Key, GlobalKey>{};

  // PageView lays out the next page, but the engine does not paint its
  // platform view until it intersects the viewport. Paint the requested
  // card behind the current one and move that same subtree back on motion.
  void _paintWheelPage(int index) {
    if (_paintingWheelPage == index || !widget.paintWheelNeighbors) {
      return;
    }
    _paintingController = widget.controller..addListener(_returnWheelPage);
    setState(() => _paintingWheelPage = index);
  }

  void _returnWheelPage() {
    if (_paintingWheelPage == null) return;
    _paintingController?.removeListener(_returnWheelPage);
    _paintingController = null;
    setState(() => _paintingWheelPage = null);
  }

  void _cancelWaitingWheel({
    bool commit = false,
    VoidCallback? previousCancel,
  }) {
    if (!commit) _returnWheelPage();
    if (!commit && _waitingDeadline != null) {
      (previousCancel ?? widget.cancelWheelPreview)();
      // Remaining recorded steps are relative to the cancelled first step.
      if (_waitingDistance == 0) _startupSteps.clear();
    }
    if (_waitingFrame case final id?) {
      WidgetsBinding.instance.cancelFrameCallbackWithId(id);
    }
    _waitingDeadline?.cancel();
    _waitingDeadline = null;
    _galleryDeadline?.cancel();
    _galleryDeadline = null;
    _waitingFrame = null;
    _waitingDistance = 0;
  }

  void _waitForWheelFrame(
    PointerScrollEvent? event,
    int destination,
    Object identity,
  ) {
    final step = destination - widget.index;
    final binding = WidgetsBinding.instance;
    _paintWheelPage(destination);
    // A private original may still be arriving in authorized chunks. Bound
    // that exception from the first wheel event, even if the request stalls.
    final filePending = widget.waitingForWheelFile;
    if (filePending != null && filePending(destination) != false) {
      _galleryDeadline = Timer(const Duration(seconds: 8), _cancelWaitingWheel);
    }
    _armWheelDeadline(step);
    void resume(Duration _) {
      _waitingFrame = null;
      if (!mounted) return;
      final controller = widget.controller;
      final from = widget.index;
      final to = from + step;
      if (controller.positions.length != 1 ||
          !controller.position.hasContentDimensions ||
          controller.position.isScrollingNotifier.value ||
          controller.page != from.toDouble() ||
          to < 0 ||
          to >= widget.itemCount ||
          _pointers.isNotEmpty ||
          !widget.scrollable) {
        _cancelWaitingWheel();
        return;
      }
      final target = widget.wheelTarget?.call(from, to);
      if (target == null || target.identity != identity) {
        _cancelWaitingWheel();
        return;
      }
      if (!target.ready) {
        _paintWheelPage(to);
        _waitingFrame = binding.scheduleFrameCallback(resume);
        return;
      }
      final distance = _waitingDistance;
      _cancelWaitingWheel(commit: true);
      if (event == null) {
        _animateStartupStep(to);
      } else {
        _applyWheel(event, distance);
      }
    }

    _waitingFrame = binding.scheduleFrameCallback(resume);
  }

  void resumeGuestWheel(double distance) {
    if (!widget.scrollable ||
        widget.wheelTarget == null ||
        _pointers.isNotEmpty ||
        _wheelDrag != null ||
        _waitingFrame != null ||
        !distance.isFinite ||
        widget.controller.positions.length != 1 ||
        widget.controller.position.isScrollingNotifier.value) {
      return;
    }
    _wheel(PointerScrollEvent(scrollDelta: Offset(0, distance)));
  }

  void _armWheelDeadline(int step) {
    _waitingDeadline?.cancel();
    _waitingDeadline = Timer(const Duration(seconds: 3), () {
      final to = widget.index + step;
      if (_galleryDeadline == null ||
          !mounted ||
          to < 0 ||
          to >= widget.itemCount ||
          widget.waitingForWheelFile?.call(to) != true) {
        _cancelWaitingWheel();
      }
    });
  }

  void _previewSignal(PointerSignalEvent event) {
    if (!mounted || !widget.paintWheelNeighbors || widget.wheelTarget == null) {
      return;
    }
    final box = context.findRenderObject();
    if (box is! RenderBox ||
        !box.hasSize ||
        !box.size.contains(box.globalToLocal(event.position))) {
      return;
    }
    _onWheelSignal(event);
  }

  void _onWheelSignal(PointerSignalEvent event) {
    if (widget.nativeHomeScroll) return;
    if (widget.scrollable &&
        event is PointerScrollEvent &&
        !HardwareKeyboard.instance.isControlPressed &&
        event.scrollDelta.dy.abs() > event.scrollDelta.dx.abs()) {
      GestureBinding.instance.pointerSignalResolver.register(
        event,
        (_) => _wheel(event),
      );
    }
  }

  // Only direct wheel movement drives the pager. The native snap surface
  // reports release independently of the Flutter animation.
  void _moveHomeScroll(double delta) {
    final controller = widget.controller;
    if (!mounted ||
        !widget.nativeHomeScroll ||
        !widget.scrollable ||
        _pointers.isNotEmpty ||
        controller.positions.length != 1 ||
        !controller.position.hasContentDimensions ||
        widget.itemCount == 0 ||
        delta == 0) {
      return;
    }
    if (widget.atHomeEntry &&
        delta < 0 &&
        _wheelDrag == null &&
        _swipe.destination == null &&
        controller.page == widget.index.toDouble()) {
      return;
    }
    if (_waitingFrame != null) _cancelWaitingWheel();
    _applyWheel(null, delta);
  }

  void _cancelHomeScroll() {
    if (_wheelDrag == null) return;
    _swipe.destination = _swipe.origin;
    _swipe.released = true;
    _swipe.wheelRelease = true;
    _wheelDrag?.cancel();
  }

  void _releaseHomeScroll(bool? quick) {
    if (!mounted || !widget.nativeHomeScroll || _wheelDrag == null) return;
    if (quick == null) {
      // Focus loss may suspend frame callbacks before a glide completes.
      // Resolve an interrupted drag to a whole page synchronously.
      final controller = widget.controller;
      if (controller.positions.length == 1 &&
          controller.position.hasContentDimensions &&
          widget.itemCount > 0) {
        final target = (controller.page ?? widget.index.toDouble())
            .round()
            .clamp(0, widget.itemCount - 1);
        alignToPage(target);
      } else {
        _cancelHomeScroll();
      }
      return;
    }
    _shortWheel = quick;
    // Only desktop Safari uses the native surface with painted Home neighbors.
    _swipe.safariRelease = widget.paintWheelNeighbors;
    _finishWheel();
  }

  void _wheel(PointerScrollEvent event) {
    final controller = widget.controller;
    if (controller.positions.length != 1 || widget.itemCount == 0) return;
    final position = controller.position;
    var delta = event.scrollDelta.dy;
    // Drop a backward start before creating a drag, waiting for media
    // or recording a tail that could consume the first upward gesture.
    if (widget.atHomeEntry &&
        delta < 0 &&
        _wheelDrag == null &&
        _swipe.destination == null &&
        controller.page == widget.index.toDouble()) {
      return;
    }
    final phase = widget.wheelPhase(event.timeStamp);
    if (widget.usesHomeGestures) {
      // A touch or mouse drag owns its position, even while the trackpad
      // is still delivering packets from the previous gesture.
      if (_pointers.isNotEmpty) return;
      // Estimated decay only belongs to a flick. A held drag can slow
      // down, stop and reverse without being released.
      final momentum =
          phase == 'momentum' ||
          (phase == 'decay' && (_wheelDrag == null || _shortWheel));
      // Count *every* packet towards the end of the gesture, including
      // native momentum and ignored deltas after reaching the neighbor.
      final gap = event.timeStamp - _lastWheelPacket;
      _lastWheelPacket = event.timeStamp;
      final magnitude = delta.abs();
      final previousDelta = _previousWheelDelta;
      final previous = previousDelta.abs();
      final low = _beforePreviousMagnitude;
      _beforePreviousMagnitude = previous;
      _previousWheelDelta = momentum ? 0 : delta;
      // Only direct samples move the deck. Browser inertia marks release
      // and must never carry a held drag across the halfway point.
      if (momentum) {
        if (_wheelDrag != null) _finishHomeWheel();
        _homeMomentum = true;
        _quietWheelPackets = 0;
        return;
      }
      final contact = phase == 'contact' || (_homeMomentum && phase == 'start');
      final rising =
          _homeTail != 0 &&
          gap <= _wheelGap &&
          previousDelta * delta > 0 &&
          delta.sign == _homeTail &&
          low > 0 &&
          low <= 12 &&
          previous > low &&
          magnitude > previous &&
          magnitude - low >= 8;
      final fresh =
          contact ||
          (event.timeStamp == Duration.zero && phase.isEmpty) ||
          gap >= _wheelGap ||
          (_homeTail != 0 &&
              (rising ||
                  (_quietWheelPackets >= 2 && magnitude >= 8) ||
                  (gap.inMilliseconds >= 40 &&
                      (phase == 'start' ||
                          (previous > 0 && magnitude >= previous * 2)))));
      if (_homeTail != 0) {
        if (!fresh && delta.sign == _homeTail) {
          _quietWheelPackets = magnitude <= 5 ? _quietWheelPackets + 1 : 0;
          return;
        }
        if (rising && !contact) delta += previousDelta;
        _homeTail = 0;
        _quietWheelPackets = 0;
      }
      // Only the fallback receives raw, possibly batched wheel packets.
      // The native Mac surface above never infers release from a delay.
      if (_wheelDrag != null &&
          _shortWheel &&
          (contact ||
              (gap >= _wheelGap &&
                  _wheelDistance.abs() >= position.viewportDimension))) {
        _finishWheel();
      }
      if (_wheelDrag != null &&
          _shortWheel &&
          phase.isEmpty &&
          _wheelDistance.abs() >= _wheelThreshold &&
          delta * _wheelDistance > 0 &&
          previous > 0 &&
          previous <= 5 &&
          magnitude <= previous) {
        _finishHomeWheel();
        _quietWheelPackets = 2;
        return;
      }
      _homeMomentum = false;
      if (_waitingFrame != null) _cancelWaitingWheel();
      _homeWheelStart ??= event.timeStamp;
      // With no event clock the duration is unknown. Use the actual
      // fraction dragged instead of treating every stroke as instantaneous.
      _shortWheel =
          (event.timeStamp != Duration.zero || phase == 'start') &&
          event.timeStamp - _homeWheelStart! <= _wheelGap;
      _applyWheel(event, delta);
      return;
    }
    if (phase == 'momentum') {
      _finishWheel();
      return;
    }
    if (_wheelDrag != null && phase == 'start') _finishWheel();
    final fresh =
        phase == 'start' || event.timeStamp - _lastWheelPacket > _wheelGap;
    _lastWheelPacket = event.timeStamp;
    if (_waitingFrame != null) {
      if (!fresh) {
        delta += _waitingDistance;
        if (delta != 0 && delta.sign == _waitingDistance.sign) {
          _waitingDistance = delta;
          return;
        }
      }
      _cancelWaitingWheel();
      if (delta == 0) return;
    }
    if (widget.wheelTarget != null && _pointers.isEmpty) {
      // A trackpad can cross the starting point in the same drag. Check the
      // new neighbor before moving beyond the currently playing page.
      final starting =
          _wheelDrag == null &&
          !position.isScrollingNotifier.value &&
          controller.page == widget.index.toDouble();
      final distance = _wheelDrag == null ? delta : _wheelDistance + delta;
      final crossing =
          _wheelDrag != null &&
          _swipe.origin == widget.index &&
          distance.sign != _wheelDistance.sign;
      if (crossing) widget.cancelWheelPreview();
      final to = widget.index + distance.sign.toInt();
      if ((starting || crossing) &&
          distance != 0 &&
          to >= 0 &&
          to < widget.itemCount) {
        final target = widget.wheelTarget!(widget.index, to);
        if (target != null && !target.ready) {
          if (crossing) alignToPage(widget.index);
          _waitingDistance = distance;
          _waitForWheelFrame(event, to, target.identity);
          return;
        }
      }
    }
    _applyWheel(event, delta);
  }

  void _finishHomeWheel() {
    if (_wheelDrag == null) return;
    final direction = _wheelDistance.sign.toInt();
    final previous = _previousWheelDelta;
    final low = _beforePreviousMagnitude;
    _finishWheel();
    _previousWheelDelta = previous;
    _beforePreviousMagnitude = low;
    _homeTail = direction;
  }

  void _applyWheel(PointerScrollEvent? event, double delta) {
    final controller = widget.controller;
    final position = controller.position;
    if (_wheelDrag == null) {
      _wheelDistance = 0;
      _applied = _motion.value = position.pixels;
      // A drag that interrupts a glide can continue the same scroll activity.
      // In that case Flutter emits no new ScrollStartNotification.
      if (position.isScrollingNotifier.value) {
        _beginDrag(position.pixels, controller.page?.round() ?? widget.index);
      }
      _wheelDrag = position.drag(
        DragStartDetails(
          globalPosition: event?.position ?? Offset.zero,
          kind: event?.kind ?? PointerDeviceKind.trackpad,
        ),
        _clearWheel,
      );
    }
    if (widget.usesHomeGestures && delta * _wheelDistance < 0) {
      // Do not make the user unwind travel past the first or last card.
      _wheelDistance = position.pixels - _swipe.startPixels;
    }
    _wheelDistance += delta;
    final base = _swipe.origin ?? widget.index;
    final height = position.viewportDimension;
    // Keep the origin until release. A single stroke and its trailing
    // packets can reach the adjacent card but cannot start another page.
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
    if (widget.usesHomeGestures || delta.abs() <= 96) {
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
    if (event == null) return;
    if (widget.usesHomeGestures) {
      // Fallback for devices without a native scrollend surface.
      _wheelEnd = Timer(
        _shortWheel ? _wheelReleaseDelay : _wheelGap,
        _finishHomeWheel,
      );
    } else {
      _wheelEnd = Timer(_wheelGap, _finishWheel);
    }
  }

  bool _onScroll(ScrollNotification event) {
    if (event.depth != 0 || event.metrics.axis != Axis.vertical) return false;
    // correctBy is silent. If the first drag crosses the midpoint in one
    // update, PageView can mistake the old index for an already reported page.
    if (_renumberedPage != null && event is ScrollUpdateNotification) {
      final page = (event.metrics as PageMetrics).page?.round();
      if (page != null && page != _renumberedPage) _pageChanged(page);
    }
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
      final interrupted =
          widget.nativeHomeScroll &&
          destination == null &&
          (page - target).abs() >= 0.0001;
      if (interrupted || (destination != null && _swipe.released)) {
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
          alignToPage(destination ?? target, keepSteps: true);
        });
        WidgetsBinding.instance.ensureVisualUpdate();
      }
      if ((page - target).abs() < 0.0001 &&
          (target != widget.index ||
              _startupSteps.isNotEmpty ||
              widget.wheelTarget != null)) {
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
          if (target != widget.index) {
            widget.onSettled(target);
          } else if (widget.wheelTarget != null &&
              _waitingDeadline == null &&
              _wheelDrag == null) {
            widget.cancelWheelPreview();
          }
        });
        WidgetsBinding.instance.ensureVisualUpdate();
      }
    }
    return false;
  }

  @override
  void dispose() {
    _paintingController?.removeListener(_returnWheelPage);
    _paintingWheelPage = null;
    _cancelWaitingWheel();
    _wheelDrag?.cancel();
    _wheelEnd?.cancel();
    _motion.dispose();
    super.dispose();
  }

  bool _startupScheduled = false;

  void _scheduleStartupStep() {
    if (_startupScheduled ||
        !widget.scrollable ||
        (widget.takeStartupSteps == null && _startupSteps.isEmpty)) {
      return;
    }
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
    final pageKey = widget.pageKey;
    final painting = _paintingWheelPage;
    // Same bounds as homeFeedNeighbors(preferPrevious: true). Only retain
    // pages the user has already reached or PageView has already laid out.
    final firstKept = firstRetainedHomePage(widget.index, widget.itemCount);
    Widget card(BuildContext context, int index) {
      final child = widget.itemBuilder(context, index);
      if (!widget.paintWheelNeighbors) return child;
      // Grant confirmation or tab visibility may change wheelTarget while
      // the same gallery is already mounted. Keep its layout key throughout.
      final page = pageKey!(index);
      if (!_wheelPageKeys.containsKey(page)) {
        _wheelPageKeys.removeWhere((_, key) => key.currentContext == null);
      }
      return KeyedSubtree(
        key: _wheelPageKeys[page] ??= GlobalKey(),
        child: child,
      );
    }

    return NotificationListener<ScrollNotification>(
      onNotification: _onScroll,
      child: Stack(
        fit: StackFit.expand,
        children: [
          if (painting != null && painting < widget.itemCount)
            ExcludeSemantics(
              child: IgnorePointer(child: card(context, painting)),
            ),
          VerticalMediaFeed(
            controller: widget.controller,
            onPageChanged: _pageChanged,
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
                    homeWheel: widget.usesHomeGestures,
                    onEdgeStep: _keepEdgeStep,
                    parent: const ClampingScrollPhysics(),
                  )
                : const NeverScrollableScrollPhysics(),
            findChildIndexCallback: pageKey == null
                ? null
                : (key) {
                    for (var i = 0; i < widget.itemCount; i++) {
                      if (pageKey(i) == key) return i;
                    }
                    return null;
                  },
            itemBuilder: pageKey == null
                ? widget.itemBuilder
                : (context, index) => KeyedSubtree(
                    key: pageKey(index),
                    child: index == painting
                        ? const SizedBox.expand()
                        : widget.paintWheelNeighbors
                        ? _HomeCard(
                            retain:
                                index >= firstKept &&
                                index < firstKept + feedHeroCardCount,
                            child: card(context, index),
                          )
                        : card(context, index),
                  ),
          ),
          if (widget.nativeHomeScroll)
            web.homeScrollInput(_moveHomeScroll, _releaseHomeScroll),
          // PageView ignores hits on its children during motion. Keep receiving
          // wheel momentum here, including packets arriving between two pages.
          Listener(
            behavior: HitTestBehavior.translucent,
            onPointerDown: (event) {
              _cancelWaitingWheel();
              if (widget.usesHomeGestures && _pointers.isEmpty) {
                _homePointerStart = event.timeStamp;
                _swipe.quickTouch = false;
              }
              if (widget.usesHomeGestures && _wheelDrag == null) {
                // A real contact ends the preceding wheel sequence.
                _homeTail = 0;
                _homeMomentum = false;
                _quietWheelPackets = 0;
                _previousWheelDelta = _beforePreviousMagnitude = 0;
              }
              _pointers.add(event.pointer);
            },
            onPointerUp: (event) {
              final start = _homePointerStart;
              _swipe.quickTouch =
                  start != null &&
                  _pointers.length == 1 &&
                  event.timeStamp - start <= _shortGesture;
              _homePointerStart = null;
              _pointers.remove(event.pointer);
            },
            onPointerCancel: (event) {
              _homePointerStart = null;
              _swipe.quickTouch = false;
              _pointers.remove(event.pointer);
            },
            onPointerSignal: _onWheelSignal,
          ),
        ],
      ),
    );
  }
}

class _HomeCard extends StatefulWidget {
  const _HomeCard({required this.retain, required this.child});
  final bool retain;
  final Widget child;

  @override
  State<_HomeCard> createState() => _HomeCardState();
}

class _HomeCardState extends State<_HomeCard>
    with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => widget.retain;

  @override
  void didUpdateWidget(_HomeCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.retain != oldWidget.retain) updateKeepAlive();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return widget.child;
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
  bool startupReplay = false;
  bool safariRelease = false;
  bool blockPrevious = false;
  bool quickTouch = false;

  void begin(double pixels, int currentIndex) {
    origin = currentIndex;
    destination = null;
    startPixels = pixels;
    startupReplay = false;
    safariRelease = false;
    blockPrevious = false;
    lastDelta = 0;
    boundaryOverscroll = 0;
    released = false;
    wheelRelease = false;
  }

  void reset() {
    startupReplay = false;
    safariRelease = false;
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
    bool home,
    void Function(int, int) onEdgeStep,
  ) {
    if (origin case final base? when !released) {
      final distance = position.pixels - startPixels;
      final far = distance.abs() >= position.viewportDimension / 2;
      final deliberate =
          distance.abs() >= threshold && distance * lastDelta > 0;
      final flick = velocity.abs() >= minVelocity && distance * velocity > 0;
      final offset = position.pixels - base * position.viewportDimension;
      final step = home
          ? quickTouch
                ? distance.sign.toInt()
                : offset.abs() >= position.viewportDimension / 2
                ? offset.sign.toInt()
                : 0
          : far || deliberate || flick
          ? distance.sign.toInt()
          : 0;
      final lastPage = (position.maxScrollExtent / position.viewportDimension)
          .round();
      if ((step > 0 && base == lastPage) || (step < 0 && base == 0)) {
        onEdgeStep(step, base);
      }
      commit(
        (base + step).clamp(
          blockPrevious ? math.min(base, lastPage) : 0,
          lastPage,
        ),
      );
      released = true;
    }
    return destination;
  }
}

class _AvatarPagePhysics extends PageScrollPhysics {
  const _AvatarPagePhysics({
    required this.swipe,
    required this.isWheel,
    required this.homeWheel,
    required this.onEdgeStep,
    super.parent,
  });
  final _AvatarSwipe swipe;
  final bool Function() isWheel;
  final bool homeWheel;
  final void Function(int, int) onEdgeStep;

  @override
  _AvatarPagePhysics applyTo(ScrollPhysics? ancestor) => _AvatarPagePhysics(
    swipe: swipe,
    isWheel: isWheel,
    homeWheel: homeWheel,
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
      homeWheel,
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
      if (homeWheel) {
        if (swipe.safariRelease) {
          // A delayed WebKit frame can otherwise consume a whole short flick.
          // Start at the release pixel. A new drag can take over on any tick.
          return _HomeWheelGlide(
            position.pixels,
            target,
            (0.048 + 0.080 * pages).clamp(0.048, 0.200),
          );
        }
        if (swipe.startupReplay) {
          return _HomeWheelGlide(
            position.pixels,
            target,
            (0.038 + 0.034 * pages).clamp(0.038, 0.072),
          );
        }
        // A short remaining distance should not hold up the next stroke.
        final seconds = (0.072 * pages).clamp(0.016, 0.072);
        return _AvatarGlide(
          position.pixels,
          target,
          2 * remaining / seconds,
          seconds,
        );
      }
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
    if (homeWheel) {
      // Touch releases use the same one-card destination and can be
      // interrupted immediately. Keep the finger's release velocity.
      if (swipe.quickTouch) {
        const seconds = 0.072;
        return _AvatarGlide(
          position.pixels,
          target,
          2 * remaining / seconds,
          seconds,
        );
      }
      final duration = (0.055 + 0.05 * pages).clamp(0.055, 0.105);
      return _AvatarGlide(position.pixels, target, velocity, duration);
    }
    final seconds = (0.12 + 0.18 * pages).clamp(0.13, 0.55);
    return _AvatarGlide(position.pixels, target, velocity, seconds);
  }

  @override
  double applyBoundaryConditions(ScrollMetrics position, double value) {
    final start = swipe.origin;
    if (start != null) {
      final height = position.viewportDimension;
      if (swipe.blockPrevious && value < swipe.startPixels) {
        return value - math.min(position.pixels, swipe.startPixels);
      }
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

// A slow WebKit frame must not consume the entire remaining Home glide.
// The scroll activity queries position, velocity and completion at the same
// timestamp. Advance the animation clock only once for that timestamp.
class _HomeWheelGlide extends _AvatarGlide {
  _HomeWheelGlide(double from, double to, double duration)
    : super(from, to, (to - from) / duration, duration);
  double _last = 0, _elapsed = 0;
  double _clock(double time) {
    if (time > _last) {
      _elapsed += math.min(time - _last, 0.024);
      _last = time;
    }
    return _elapsed;
  }

  @override
  double x(double time) => super.x(_clock(time));
  @override
  double dx(double time) => super.dx(_clock(time));
  @override
  bool isDone(double time) => super.isDone(_clock(time));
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
