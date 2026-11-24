# 01) Auth (Login/Register) – Desktop/Mobile inkl. Hintergrundvideo & PasswordGate

## Entry-Chain (App-Start)

Die App startet über `HauauApp` und setzt als `home`:

- `PasswordGate(child: AuthGate())` (nur Web + nur hauau.de Domain)
- `AuthGate` entscheidet per `FirebaseAuth.instance.authStateChanges()` zwischen `AuthScreen` und `HomeNavigationScreen`.

**Wichtig für Porting:** Diese Chain ist der “erste Screen”, den man bei `hauau.de` sieht.

Code (Quelle: `lib/main.dart`):

```dart
home: const _ResumeRouter(
  child: PasswordGate(child: AuthGate()),
),
```

## PasswordGate (nur Web, nur Prod-Domain)

Zweck: Vor dem eigentlichen Auth-Screen liegt ein Passwortschutz (SharedPreferences), aber **nur** auf `hauau.de`/`www.hauau.de`.

- Dev/localhost: Gate ist automatisch offen
- Native (iOS/Android/Desktop): Gate ist aus

Quelle: `lib/widgets/password_gate.dart`

Wichtigster Teil (Prod-Domain Check + Pref-Flag):

```dart
final host = Uri.base.host;
if (host != 'www.hauau.de' && host != 'hauau.de') {
  _isAuthenticated = true;
  return;
}

final saved = prefs.getBool('web_password_verified') ?? false;
_isAuthenticated = saved;
```

## AuthGate (Routing nach Login)

Quelle: `lib/auth_gate.dart`

- `user == null` → `AuthScreen`
- `user != null` → `HomeNavigationScreen`

```dart
final user = snapshot.data;
if (user == null) return const AuthScreen();
return const HomeNavigationScreen();
```

## AuthScreen – Desktop/Mobile Struktur

Quelle: `lib/screens/auth_screen.dart`

### Gemeinsame UI

- Top-Bar (Sprache + Login/Register) wird **erst ab `_showContent == true`** angezeigt.
- Login/Register Dialog ist in `_showAuthDialog()` (ein Dialog-Flow für beide Modi).

### Desktop Web (und jetzt auch Mobile Web): Hintergrundvideo + Fade-In

Zielverhalten: **Video (landscape) als Hintergrund**, Content “fadet” ab ~2s ein.

- `_initIntroVideoIfNeeded()` startet:
  - `_showIntro = true`
  - `_scheduleIntroContentFade()` → setzt `_showContent = true` und startet `FadeTransition`
  - lädt `assets/universalVideo/kling_hauau1.mp4`, muted/loop, `play()`
- **Autoplay-Block (iOS/Safari):** Wenn `isPlaying` nach kurzem Delay nicht `true` wird, bleibt das Video als Standbild (seekTo(0)+pause) und darunter/alternativ wird das Poster benutzt.

Kern-Idee (Quelle: `lib/screens/auth_screen.dart`):

```dart
// Web: Video laden + muted starten; wenn Autoplay blockiert → Standbild
await controller.setVolume(0.0);
await controller.play();
await Future.delayed(const Duration(milliseconds: 500));
if (!controller.value.isPlaying) {
  await controller.seekTo(Duration.zero);
  await controller.pause();
}
```

### Mobile Native (iOS/Android): Poster-Fallback

Auf Native wird das **PNG-Poster** als Background genutzt:

- `assets/universalVideo/kling_hauau1.png`
- `BoxFit.cover`, `Alignment.center` → landscape wird zentriert und ggf. gecropped.

```dart
Image.asset(
  'assets/universalVideo/kling_hauau1.png',
  fit: BoxFit.cover,
  alignment: Alignment.center,
)
```

### Lautsprecher-Button (Audio-Enable auf Mobile Web)

Der Lautsprecher liegt **über** dem Content im `Stack`, damit er nicht von der Scroll-UI “weggefangen” wird.

Beim Tap:

- toggelt `_introMuted`
- versucht zusätzlich `controller.play()` (iOS erlaubt Audio meist erst nach User-Interaktion)
- setzt `setVolume(0/1)`

```dart
onTap: () async {
  _introMuted = !_introMuted;
  if (!_introMuted) await _introVideoController?.play();
  await _introVideoController?.setVolume(_introMuted ? 0.0 : 1.0);
}
```

## Übernahme in neues Projekt (Minimal)

1. Assets kopieren:

```text
assets/universalVideo/kling_hauau1.mp4
assets/universalVideo/kling_hauau1.png
```

2. `pubspec.yaml`:

```yaml
flutter:
  assets:
    - assets/universalVideo/
```

3. Dependencies (mindestens):

- `firebase_auth`
- `shared_preferences`
- `video_player`

4. Start-Chain übernehmen:

- `home: PasswordGate(child: AuthGate())`

