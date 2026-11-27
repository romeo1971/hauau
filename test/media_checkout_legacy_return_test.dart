import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sunriza26/services/media_checkout_return.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setupFirebaseCoreMocks();
  setUpAll(() => Firebase.initializeApp());

  test(
    'reads the old hash route and the newer outer query without accepting cancelled returns',
    () {
      String? session(String url) =>
          MediaCheckoutReturn.mediaSessionId(Uri.parse(url));
      expect(
        session(
          'https://example.test/#/media/checkout?success=true&type=media&session_id=cs_hash',
        ),
        'cs_hash',
      );
      expect(
        session('https://example.test/?session_id=cs_outer#/media/checkout'),
        'cs_outer',
      );
      expect(
        session(
          'https://example.test/#/media/checkout?cancelled=true&session_id=cs_cancel',
        ),
        isNull,
      );
      expect(
        session(
          'https://example.test/?success=true&session_id=cs_credits#/payment-overview',
        ),
        isNull,
      );
    },
  );

  test(
    'legacy chat returns route once per purchase and keep the exact receipt pending',
    () async {
      SharedPreferences.setMockInitialValues({});
      Uri link(
        String session, {
        String type = 'media',
        String success = 'true',
      }) => Uri(
        path: '/chat',
        queryParameters: {
          'session_id': session,
          'success': success,
          'type': type,
          'avatarId': 'same-avatar',
          'mediaName': 'duplicate-name',
        },
      );
      expect(
        await MediaCheckoutReturn.rememberLegacyMediaReturn(
          link('cs_wrong', type: 'credits'),
        ),
        isFalse,
      );
      expect(
        await MediaCheckoutReturn.rememberLegacyMediaReturn(
          link('cs_wrong', success: 'false'),
        ),
        isFalse,
      );
      expect(
        await MediaCheckoutReturn.rememberLegacyMediaReturn(
          link('other/owner'),
        ),
        isFalse,
      );
      expect(await MediaCheckoutReturn.pending(), isEmpty);
      expect(
        await MediaCheckoutReturn.rememberLegacyMediaReturn(link('cs_first')),
        isTrue,
      );
      expect(
        await MediaCheckoutReturn.rememberLegacyMediaReturn(link('cs_first')),
        isFalse,
      );
      expect(
        await MediaCheckoutReturn.rememberLegacyMediaReturn(link('cs_second')),
        isTrue,
      );
      expect(
        await MediaCheckoutReturn.rememberLegacyMediaReturn(link('cs_first')),
        isFalse,
      );
      expect(
        await MediaCheckoutReturn.pending(),
        unorderedEquals(['cs_first', 'cs_second']),
      );
      expect(await MediaCheckoutReturn.confirm('cs_first'), isTrue);
      expect(
        await MediaCheckoutReturn.rememberLegacyMediaReturn(link('cs_first')),
        isFalse,
      );
      expect(await MediaCheckoutReturn.pending(), ['cs_second']);
    },
  );
}
