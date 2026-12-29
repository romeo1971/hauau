# 05) Prod/Dev Setup – was wir gemacht haben (Checkliste für neues Projekt)

Ziel: **2 getrennte Umgebungen** (Firebase + Keys + Hosting Deploy), ohne dass man beim neuen Projekt irgendeinen Schritt vergisst.

## A) Flutter Entry-Points (Dev vs Prod)

### Dev

`lib/main.dart` und `lib/main_dev.dart` verwenden `lib/firebase_options_dev.dart`.

### Prod

`lib/main_prod.dart` verwendet `lib/firebase_options_hauau_prod.dart`.

Für iOS und Android wählen `bash scripts/dev.sh build:ios prod` und
`bash scripts/dev.sh build:apk prod` den Prod-Einstieg. Ohne Ziel bleibt Dev der Standard.

## B) Clientkonfiguration

`bootstrapHauauApp()` in `lib/main.dart` übergibt die öffentlichen Einstellungen aus
`lib/config/public_client_settings.dart` an `dotenv.loadFromString`.
Vertrauliche Anbieterdaten gehören nicht in die Clientkonfiguration.

## C) Firebase Projects (2 Projekte)

Ihr habt zwei Firebase-Projekte:

- **`hauau-dev`**
- **`hauau-prod`**

### FlutterFire Options

Dateien:

- Dev: `lib/firebase_options_dev.dart` → `projectId: 'hauau-dev'`
- Prod: `lib/firebase_options_hauau_prod.dart` → `projectId: 'hauau-prod'`

**Was wir gemacht haben (für neues Projekt wiederholen):**

1. Firebase-Projekte in der Firebase Console angelegt (dev+prod)
2. Für jede Plattform Apps registriert (Web/iOS/Android/…)
3. FlutterFire CLI laufen lassen, um die Options-Dateien zu generieren und Plattform-Files zu schreiben

## D) Hosting/Deploy Setup

### Hosting Output-Pfad

Quelle: `firebase.json`

- `hosting.public` ist **`build/web`**
- `rewrites` → Single-Page-App:

```json
{"source":"**","destination":"/index.html"}
```

**Konsequenz:** Vor jedem Deploy muss ein Web-Build nach `build/web` erfolgen.

### Firebase CLI Project-Auswahl

`.firebaserc` enthält ein altes Defaultziel. Deployment-Kommandos müssen deshalb das Hauau-Projekt ausdrücklich mit `--project` setzen. Die Befehle unten wählen außerdem den passenden Flutter-Einstiegspunkt.

## E) Vollständiger Deploy durch den Betreiber

Das Skript wählt für jedes Projekt den Einstiegspunkt und die Anzeigenkonfiguration aus. Es führt auch die Web-Finalisierung mit der Firebase-Projektbindung aus. Ein einzelner Flutter-Build überspringt diesen Schritt.

### Zuerst Dev

```bash
cd /Users/hhsw/Desktop/hauau/hauau && bash scripts/firebase_deploy_all.sh -p hauau-dev
```

### Nach der Prüfung in Dev auf Prod veröffentlichen

```bash
cd /Users/hhsw/Desktop/hauau/hauau && bash scripts/firebase_deploy_all.sh -p hauau-prod
```

## F) “Gotchas”, die wir gelernt haben

1. **zsh Copy/Paste-Falle (NBSP)**  
   Wenn Befehle mit “geschützten Leerzeichen” eingefügt werden, interpretiert zsh sie als *einen* Token → `no such file or directory`.  
   Lösung: Befehle mit **normalen Spaces** tippen oder aus Plain-Text kopieren.

2. **Öffentlicher Start von hauau**  
   `lib/widgets/password_gate.dart` zeigt den Inhalt auf localhost, Dev und den Produktionsdomains direkt an.
   Die Zugangsprüfung für private Avatare und die Kontoberechtigungen gelten separat.

3. **Web: Background-Video vs. Mobile Autoplay**  
   iOS/Safari blockt Autoplay/Audio; deshalb existieren in `AuthScreen` Video-Fallback (Standbild) + PNG-Poster.

## G) Minimal-Checkliste zum Abhaken (neues Projekt)

- [ ] `main.dart` (dev) + `main_prod.dart` (prod) getrennt
- [ ] `.env.dev` + `.env.prod` erstellt (nicht committed)
- [ ] Firebase-Projekte `*-dev` + `*-prod` angelegt
- [ ] FlutterFire für beide Projekte konfiguriert (`firebase_options_dev.dart`, `firebase_options.dart`)
- [ ] `firebase.json` hosting: `public=build/web`, SPA rewrite
- [ ] Deploy-Skript/Commands dokumentiert
- [ ] Deploy-Befehl mit explizitem `--project hauau-dev` oder `--project hauau-prod` ausführen (keinen impliziten CLI-Default verwenden)

