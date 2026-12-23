import 'dart:convert';
import 'dart:js_interop';
import 'package:http/http.dart' as http;
import 'package:web/web.dart' as web;

// Only the small JSON selection needs to survive a document reload.
// Video bytes stay in Storage. A queued request is not a confirmation.
Future<http.Response> post(
  Uri url, {
  Map<String, String>? headers,
  Object? body,
  Encoding? encoding,
}) async {
  final response = await web.window
      .fetch(
        url.toString().toJS,
        web.RequestInit(
          method: 'POST',
          headers: headers!.jsify() as JSObject,
          body: (body as String).toJS,
          keepalive: true,
          credentials: 'omit',
        ),
      )
      .toDart;
  return http.Response((await response.text().toDart).toDart, response.status);
}
