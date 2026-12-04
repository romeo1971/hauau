import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show rootBundle;
import '../web/web_helpers.dart' as web;

class LocalizationService extends ChangeNotifier {
  LocalizationService({String? preloadLanguageCode}) {
    if (preloadLanguageCode != null) {
      unawaited(useLanguageCode(preloadLanguageCode));
    }
  }

  String? _loadedCode;
  String? _requestedCode;
  Map<String, String> _strings = {};

  String get activeCode => _loadedCode ?? 'en';
  // Older cached catalogs include the ad label at the start of the sponsorship text.
  String get chatAdLabel =>
      _strings['chat.adLabel'] ??
      _strings['campaign.sponsored']?.split(' · ').first ??
      'Ad';
  String? get requestedCode => _requestedCode;
  bool hasLoaded(String? code) => _loadedCode == code && _strings.isNotEmpty;

  String t(String key, {Map<String, String>? params}) {
    var value = _strings[key] ?? key;
    if (params != null) {
      params.forEach((k, v) {
        value = value.replaceAll('{$k}', v);
      });
    }
    return value;
  }

  Future<void> useLanguageCode(String? code) async {
    final target = (code == null || code.isEmpty) ? 'en' : code;
    if (_requestedCode == target) return;
    _requestedCode = target;
    final strings = await _loadJsonFor(target);
    if (_requestedCode != target) return;
    _strings = strings;
    _loadedCode = target;
    web.recordStartupLocale(target);
    notifyListeners();
  }

  Future<Map<String, String>> _loadJsonFor(String code) async {
    final candidates = <String>{
      'assets/lang/$code.json',
      'assets/lang/${code.split('-').first}.json',
      'assets/lang/en.json',
    };
    for (final path in candidates) {
      try {
        final released = await web.releaseLocaleCatalog(path);
        if (released != null) {
          return Map<String, String>.from(json.decode(released) as Map);
        }
        return await rootBundle.loadStructuredData<Map<String, String>>(path, (
          data,
        ) async {
          final Map<String, dynamic> jsonMap = json.decode(data);
          return jsonMap.map((k, v) => MapEntry(k, v.toString()));
        });
      } catch (_) {
        // try next
      }
    }
    return {};
  }
}
