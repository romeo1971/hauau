import 'dart:async';
import 'dart:collection';

/// Publishes a library page before enriching its visible rows. Changing pages
/// discards queued work and ignores results that belong to the previous page.
class MomentPageEnrichment {
  final _queue = Queue<Future<void> Function()>();
  int _active = 0;
  int _version = 0;

  void clear() {
    _version++;
    _queue.clear();
  }

  void show({
    required bool Function() current,
    required void Function() publish,
    required Iterable<Future<void> Function(bool Function())> tasks,
  }) {
    clear();
    if (!current()) return;
    final version = _version;
    bool valid() => version == _version && current();
    publish();
    for (final task in tasks) {
      _queue.add(() async {
        if (valid()) await task(valid);
      });
    }
    _drain();
  }

  void _drain() {
    while (_active < 3 && _queue.isNotEmpty) {
      _active++;
      final task = _queue.removeFirst();
      unawaited(_run(task));
    }
  }

  Future<void> _run(Future<void> Function() task) async {
    try {
      await task();
    } catch (_) {
      // Labels and media delivery can be retried on the next page visit.
    } finally {
      _active--;
      _drain();
    }
  }
}
