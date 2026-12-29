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
  Timer? _retry;
  int _revision = 0;
  int _retrySeconds = 1;
  String? _failedCode;
  @override
  void dispose() {
    _retry?.cancel();
    ++_revision;
    super.dispose();
  }

  Map<String, String> _strings = {};
  Map<String, String> _english = const {};

  String get activeCode => _loadedCode ?? 'en';
  // Older cached catalogs include the ad label at the start of the sponsorship text.
  String get chatAdLabel =>
      _strings['chat.adLabel'] ??
      _strings['campaign.sponsored']?.split(' · ').first ??
      'Ad';
  String? get requestedCode => _requestedCode;
  bool hasLoaded(String? code) => _loadedCode == code && _strings.isNotEmpty;
  bool canDisplay(String? code) =>
      hasLoaded(code) ||
      (code != null &&
          _requestedCode == code &&
          _failedCode == code &&
          hasLoaded('en'));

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
    if (_requestedCode == target && _retry == null) return;
    final language = target.split('-').first;
    final needsSupplement = language != 'en' && language != 'de';
    final retryingFallback =
        needsSupplement &&
        _english.isEmpty &&
        _requestedCode == target &&
        hasLoaded(target);
    if (_requestedCode != target) {
      _retrySeconds = 1;
      _failedCode = null;
    }
    _retry?.cancel();
    _retry = null;
    final revision = ++_revision;
    _requestedCode = target;
    // Keep an already usable target catalog when only its English
    // supplement failed. A retry should fetch just the missing file.
    final strings = retryingFallback ? _strings : await _loadJsonFor(target);
    if (revision != _revision) return;
    if (language != 'en' &&
        _english.isEmpty &&
        (strings.isEmpty || needsSupplement)) {
      final fallback = await _loadJsonFor('en');
      if (revision != _revision) return;
      _english = fallback;
    }
    if (strings.isEmpty || (needsSupplement && _english.isEmpty)) {
      _retry = Timer(Duration(seconds: _retrySeconds), () {
        if (revision == _revision) unawaited(useLanguageCode(target));
      });
      _retrySeconds = (_retrySeconds * 2).clamp(1, 30);
      if (retryingFallback) return;
    } else {
      _retrySeconds = 1;
    }
    if (strings.isEmpty) {
      final displayingFallback = canDisplay(target);
      _failedCode = target;
      // English can be displayed temporarily. It must not replace the
      // requested language in the startup preference or finish its retry.
      if (_english.isNotEmpty && !displayingFallback) {
        _strings = _english;
        _loadedCode = 'en';
        notifyListeners();
      }
      return;
    }
    _failedCode = null;
    // Keep complete catalogs on the existing single-load path. Older
    // language packs use the bundled English entries for any missing labels.
    if (language == 'en') _english = strings;
    _strings = needsSupplement ? {..._english, ...strings} : strings;
    _loadedCode = target;
    if (!retryingFallback) web.recordStartupLocale(target);
    notifyListeners();
  }

  Future<Map<String, String>> _loadJsonFor(String code) async {
    final candidates = <String>{
      'assets/lang/$code.json',
      'assets/lang/${code.split('-').first}.json',
    };
    for (final path in candidates) {
      try {
        final released = await web.releaseLocaleCatalog(path);
        if (released != null) {
          final values = Map<String, String>.from(json.decode(released) as Map);
          if (values.isNotEmpty) return values;
          continue;
        }
        final values = await rootBundle.loadStructuredData<Map<String, String>>(
          path,
          (data) async {
            final Map<String, dynamic> jsonMap = json.decode(data);
            return jsonMap.map((k, v) => MapEntry(k, v.toString()));
          },
        );
        if (values.isNotEmpty) return values;
        rootBundle.evict(path);
      } catch (_) {
        rootBundle.evict(path);
      }
    }
    return {};
  }
}
