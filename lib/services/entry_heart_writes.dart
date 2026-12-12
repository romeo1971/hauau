import 'package:flutter/foundation.dart';

import 'owner_start_session.dart';

/// A feed card can move between the startup surface and the live panel
/// while a click is in flight. Both surfaces share that write.
class EntryHeartWrites extends ChangeNotifier {
  final _active = <(OwnerLogin, String), _HeartWrite>{};

  bool? pending(OwnerLogin? viewer, String id) => _active[(viewer, id)]?.liked;

  void observe(OwnerLogin? viewer, String id, bool liked) {
    final write = _active[(viewer, id)];
    if (write != null && write.liked == liked) write.observed = true;
  }

  Future<void> set(
    OwnerLogin viewer,
    String id,
    bool liked, {
    required Future<void> Function(bool) save,
    required void Function(bool) onConfirmed,
  }) {
    final key = (viewer, id);
    final pending = _active[key];
    if (pending != null) return pending.done;
    final write = _HeartWrite(liked);
    _active[key] = write;
    write.done = Future.sync(() => save(liked))
        .then((_) {
          if (!write.observed) onConfirmed(liked);
        })
        .whenComplete(() {
          _active.remove(key);
          notifyListeners();
        });
    notifyListeners();
    return write.done;
  }
}

class _HeartWrite {
  _HeartWrite(this.liked);
  final bool liked;
  bool observed = false;
  late final Future<void> done;
}
