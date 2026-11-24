# 02) Sprache & Übersetzungen (LanguageService + LocalizationService)

## Architektur (2-Schicht-System)

1) **Persistierte Sprachwahl**: `LanguageService`
- Quelle: `lib/services/language_service.dart`
- Speichert `language_code` in `SharedPreferences`
- Schreibt/liest `users/<uid>.language` in Firestore
- Reagiert auf Login-Events (`authStateChanges`) und lädt dann Firestore-Wert nach

Kern (Quelle: `lib/services/language_service.dart`):

```dart
Future<void> setLanguage(String code) async {
  _languageCode = code;
  notifyListeners();
  await prefs.setString('language_code', code);
  await FirebaseFirestore.instance.collection('users').doc(uid).set({
    'language': code,
  }, SetOptions(merge: true));
}
```

2) **UI-Strings**: `LocalizationService`
- Quelle: `lib/services/localization_service.dart`
- Lädt JSON aus `assets/lang/<code>.json` (mit Fallback auf `<lang>.json` und `en.json`)
- `t(key, params: {...})` ersetzt `{param}`-Platzhalter
- Unterstützt “Preview”-Sprache (temporär im UI)

Kern (Quelle: `lib/services/localization_service.dart`):

```dart
Future<Map<String, String>> _loadJsonFor(String code) async {
  final candidates = [
    'assets/lang/$code.json',
    'assets/lang/${code.split('-').first}.json',
    'assets/lang/en.json',
  ];
  // ... erstes lesbares JSON wird verwendet
}
```

## MaterialApp Locale-Sync (entscheidender Punkt)

Quelle: `lib/main.dart`

- `HauauApp` ist ein `Consumer<LanguageService>` und setzt `MaterialApp.locale` auf “forced”
  - Spezialfälle: `zh-Hans` / `zh-Hant` → `Locale.fromSubtags(...)`
- Zusätzlich wird `LocalizationService.useLanguageCode(...)` per `Future.microtask` synchronisiert, damit `loc.t(...)` die richtigen Strings liefert.

Kern (Quelle: `lib/main.dart`):

```dart
final lc = langSvc.languageCode; // z.B. "de"
Locale? forced = (lc != null && lc.length == 2) ? Locale(lc) : null;

final locSvc = context.read<LocalizationService>();
final desiredCode = lc ?? 'en';
if (locSvc.activeCode != desiredCode) {
  Future.microtask(() => locSvc.useLanguageCode(desiredCode));
}
```

## LanguageScreen (UI zum Umschalten)

Quelle: `lib/screens/language_screen.dart`

- Zeigt eine Liste `supported` mit Code/Label/Flag
- Übersetzt die Sprach-Namen je nach UI-Language (z.B. Deutsch/Englisch/Spanisch/Griechisch)
- Schreibt die Wahl in Firestore (User-Dokument) und nutzt `LanguageService.setLanguage(...)`

## Assets

Pfad: `assets/lang/*.json` (37 Dateien inkl. `lang.template.json`)

Beispiel-Key (aus den JSONs): `auth.login`, `auth.register`, `welcome.rotate1`, …

`pubspec.yaml` muss enthalten:

```yaml
flutter:
  assets:
    - assets/lang/
```

## Porting-Checkliste

1. `LanguageService` + `LocalizationService` übernehmen.
2. In `main.dart` als Provider registrieren (z.B. `ChangeNotifierProvider`).
3. `MaterialApp.locale` über `LanguageService.languageCode` setzen.
4. Alle `loc.t('some.key')` Aufrufe in Screens/Widgets übernehmen.

