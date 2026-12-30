import 'package:flutter_test/flutter_test.dart';
import 'package:web/web.dart' as web;

void useBrowserLocation(String url) {
  final before = web.window.location.href;
  final history = web.window.history;
  final state = history.state;
  history.replaceState(state, '', url);
  addTearDown(() => history.replaceState(state, '', before));
}
