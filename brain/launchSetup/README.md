# hauau – Launch/Porting Blueprint (Desktop/Mobile)

Dieser Ordner beschreibt die **Desktop/Mobile-Struktur** der wichtigsten App-Teile, damit du sie in ein anderes Flutter-Projekt übernehmen kannst.

## Inhalte

- `01_auth/README.md`: Login/Register inkl. **PasswordGate**, **Intro-Video + Poster-Fallback**, Desktop/Mobile Unterschiede
- `02_i18n/README.md`: Sprache & Übersetzungssystem (`LanguageService`, `LocalizationService`, `LanguageScreen`, `main.dart` Locale-Sync)
- `03_marketplace/README.md`: “Marketplace” in hauau = **Credits/Payments + Media-Käufe + Seller Sales**
- `04_media/README.md`: Media-Upload + CRUD (Storage + Firestore + Web-vs-Native Branches)
- `05_prod_dev/README.md`: **Prod/Dev Setup** (Firebase Projects, Flutter entrypoints, Hosting Build/Deploy, Env-Files)

## Porting-Checkliste (Kurz)

1. **Assets übernehmen**
   - `assets/universalVideo/kling_hauau1.mp4`
   - `assets/universalVideo/kling_hauau1.png`
   - `assets/lang/*.json`
2. **pubspec.yaml**
   - `assets/universalVideo/` + `assets/lang/` eintragen
3. **Firebase**
   - `firebase_core`, `firebase_auth`, `cloud_firestore`, `firebase_storage`, `cloud_functions`
   - passende `firebase_options_*.dart` / `main_prod.dart`/`main_dev.dart` Bootstraps
4. **Routes/Navigation**
   - Start-Chain: `PasswordGate -> AuthGate -> AuthScreen` (oder direkt App)

