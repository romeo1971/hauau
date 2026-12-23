import 'dart:async';
import 'dart:js_interop';
import 'dart:typed_data';

import 'package:web/web.dart' as web;

const _store = 'previews';
Future<web.IDBDatabase>? _opening;

extension type _PreviewRecord._(JSObject _) implements JSObject {
  external factory _PreviewRecord({required double saved, required JSAny data});
  external double get saved;
  external JSAny get data;
}

Future<JSAny?> _result(web.IDBRequest request) {
  final done = Completer<JSAny?>();
  request.onsuccess = ((web.Event _) => done.complete(request.result)).toJS;
  request.onerror = ((web.Event _) => done.completeError(
    StateError('Preview store request failed'),
  )).toJS;
  return done.future;
}

Future<web.IDBDatabase> _open() async {
  final request = web.window.indexedDB.open('hauau.gallery.previews.v1', 1);
  request.onupgradeneeded = ((web.Event _) {
    final db = request.result as web.IDBDatabase;
    db.createObjectStore(_store).createIndex('saved', 'saved'.toJS);
  }).toJS;
  return await _result(request) as web.IDBDatabase;
}

Future<Object?> read(List<String> key, Duration? maxAge) async {
  try {
    final db = await (_opening ??= _open());
    final store = db.transaction(_store.toJS, 'readonly').objectStore(_store);
    final row = await _result(store.get(key.jsify())) as _PreviewRecord?;
    if (row == null ||
        (maxAge != null &&
            row.saved <
                DateTime.now().millisecondsSinceEpoch -
                    maxAge.inMilliseconds)) {
      return null;
    }
    final value = row.data;
    if (value.isA<JSUint8Array>()) return (value as JSUint8Array).toDart;
    return value.dartify();
  } catch (_) {
    return null;
  }
}

Future<void> write(List<String> key, Object data) async {
  if (data is Uint8List && data.length > 4 * 1024 * 1024) return;
  try {
    final db = await (_opening ??= _open());
    final store = db.transaction(_store.toJS, 'readwrite').objectStore(_store);
    final row = _PreviewRecord(
      saved: DateTime.now().millisecondsSinceEpoch.toDouble(),
      data: data is Uint8List ? data.toJS : data.jsify()!,
    );
    await _result(store.put(row, key.jsify()));
    if ((await _result(store.count()) as JSNumber).toDartInt > 128) {
      final oldest =
          await _result(store.index('saved').openKeyCursor()) as web.IDBCursor;
      await _result(store.delete(oldest.primaryKey));
    }
  } catch (_) {
    // Browser storage is optional when the quota is full or storage is disabled.
  }
}

Future<void> clearScope(List<String> scope) async {
  try {
    final db = await (_opening ??= _open());
    final store = db.transaction(_store.toJS, 'readwrite').objectStore(_store);
    await _result(
      store.delete(
        web.IDBKeyRange.bound(scope.jsify(), [...scope, []].jsify()),
      ),
    );
  } catch (_) {}
}
