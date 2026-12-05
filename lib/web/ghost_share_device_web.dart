import 'dart:async';
import 'dart:js_interop';
import 'package:web/web.dart' as web;

// Read and create in one transaction so two new tabs share one browser identity.
Future<String> shareDevice(String key, String Function() generate) async {
  final opened = Completer<web.IDBDatabase>();
  final request = web.window.indexedDB.open('hauau.avatarShares', 1);
  request.onupgradeneeded = ((web.Event _) {
    (request.result as web.IDBDatabase).createObjectStore('visits');
  }).toJS;
  request.onsuccess = ((web.Event _) => opened.complete(
    request.result as web.IDBDatabase,
  )).toJS;
  request.onerror = ((web.Event _) => opened.completeError(
    StateError('Browser storage unavailable'),
  )).toJS;
  final database = await opened.future;
  try {
    final result = Completer<String>();
    final transaction = database.transaction('visits'.toJS, 'readwrite');
    final store = transaction.objectStore('visits');
    final read = store.get(key.toJS);
    late String value;
    read.onsuccess = ((web.Event _) {
      final saved = read.result as JSString?;
      value = saved?.toDart ?? generate();
      if (saved == null) store.put(value.toJS, key.toJS);
    }).toJS;
    transaction.oncomplete = ((web.Event _) => result.complete(value)).toJS;
    transaction.onabort = ((web.Event _) => result.completeError(
      StateError('Browser storage unavailable'),
    )).toJS;
    return await result.future;
  } finally {
    database.close();
  }
}
