import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/services/moment_page_enrichment.dart';

void main() {
  test(
    'metadata publishes before enrichment, with bounded parallelism and stale results discarded',
    () async {
      final pages = MomentPageEnrichment();
      final log = <String>[];
      final slots = <Completer<void>>[];
      var active = 0, peak = 0;
      var signedIn = true;
      Future<void> Function(bool Function()) task(String name) =>
          (valid) async {
            log.add('start $name');
            active++;
            if (active > peak) peak = active;
            final slot = Completer<void>();
            slots.add(slot);
            await slot.future;
            active--;
            if (valid()) log.add('done $name');
          };
      pages.show(
        current: () => signedIn,
        publish: () => log.add('metadata A'),
        tasks: ['labels', 'file1', 'file2', 'file3'].map(task),
      );
      expect(log, ['metadata A', 'start labels', 'start file1', 'start file2']);
      slots.first.complete();
      await Future<void>.delayed(Duration.zero);
      expect(log.sublist(4), ['done labels', 'start file3']);
      pages.show(
        current: () => signedIn,
        publish: () => log.add('metadata B'),
        tasks: [task('new')],
      );
      expect(log.last, 'metadata B');
      slots[1].complete();
      await Future<void>.delayed(Duration.zero);
      expect(log.last, 'start new');
      signedIn = false;
      for (final slot in slots.where((s) => !s.isCompleted)) {
        slot.complete();
      }
      await Future<void>.delayed(Duration.zero);
      expect(log.where((s) => s.startsWith('done')), ['done labels']);
      expect(peak, 3);
    },
  );

  test(
    'failed delivery keeps metadata and allows queued visible jobs to run',
    () async {
      final pages = MomentPageEnrichment();
      final log = <int>[];
      pages.show(
        current: () => true,
        publish: () => log.add(0),
        tasks: [
          (_) async {
            throw StateError('delivery unavailable');
          },
          for (var i = 1; i <= 4; i++)
            (_) async {
              log.add(i);
            },
        ],
      );
      await Future<void>.delayed(Duration.zero);
      expect(log, [0, 1, 2, 3, 4]);
    },
  );
}
