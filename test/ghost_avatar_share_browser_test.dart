@TestOn('browser')
library;

import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/services/ghost_avatar_share.dart';
import 'package:sunriza26/services/ghost_share_device.dart'
    if (dart.library.js_interop) 'package:sunriza26/web/ghost_share_device_web.dart';

void main() {
  test(
    'WhatsApp text preserves the public feed route and optional sender token',
    () {
      const token = '0123456789abcdef0123456789abcdef';
      for (final origin in [
        'http://localhost:5123',
        'https://hauau-dev.web.app',
        'https://www.hauau.de',
      ]) {
        final share = GhostAvatarShare.url(origin, 'avatar-A', token);
        final whatsApp = Uri.https('wa.me', '/', {'text': 'Avatar A\n$share'});
        final received = Uri.parse(
          whatsApp.queryParameters['text']!.split('\n').last,
        );
        expect(received.origin, origin);
        final route = Uri.parse(received.fragment);
        expect(route.pathSegments, ['feed', 'avatar-A']);
        expect(route.queryParameters['share'], token);
        expect(
          GhostAvatarShare.url(origin, 'avatar-A', null),
          '$origin/#/feed/avatar-A',
        );
      }
    },
  );

  test(
    'parallel first opens and a later reopen use one persistent guest identity per avatar',
    () async {
      final scope = 'test.${DateTime.now().microsecondsSinceEpoch}';
      var generated = 0;
      String generate() => 'guest-${++generated}';
      final tabs = await Future.wait([
        shareDevice('$scope.A', generate),
        shareDevice('$scope.A', generate),
      ]);
      expect(tabs.toSet(), hasLength(1));
      expect(await shareDevice('$scope.A', generate), tabs.first);
      expect(await shareDevice('$scope.B', generate), isNot(tabs.first));
      expect(generated, 2);
    },
  );
}
