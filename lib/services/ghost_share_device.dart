import 'package:shared_preferences/shared_preferences.dart';

Future<String> shareDevice(String key, String Function() generate) async {
  final preferences = await SharedPreferences.getInstance();
  final saved = preferences.getString(key);
  if (saved != null) return saved;
  final value = generate();
  if (!await preferences.setString(key, value)) {
    throw StateError('Could not save the avatar share identifier.');
  }
  return value;
}
