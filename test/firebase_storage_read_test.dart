import 'package:firebase_core/firebase_core.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/screens/firebase_test_screen.dart';

void main() {
  test('only a successful metadata read confirms storage access', () async {
    expect(await storageReadResult(() async {}), 'storage.readOk');
    for (final entry in {
      'object-not-found': 'storage.testMissing',
      'storage/unauthorized': 'storage.readDenied',
      'unauthenticated': 'storage.readDenied',
      'retry-limit-exceeded': 'storage.readFailed',
    }.entries) {
      expect(
        await storageReadResult(
          () async => throw FirebaseException(
            plugin: 'firebase_storage',
            code: entry.key,
          ),
        ),
        entry.value,
      );
    }
    expect(
      await storageReadResult(() async => throw StateError('offline')),
      'storage.readFailed',
    );
  });
}
