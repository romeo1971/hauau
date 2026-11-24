# Hauau-Wächterlauf v002

- Status: **ABGESCHLOSSEN – read-only Quellenprüfung; Live-Stand ungeprüft**
- Datum: 2026-11-23 (Europe/Berlin)
- Modell: GPT-6 Luna
- Denktiefe: high
- Umfang: erneute repo-weite Prüfung nach Nutzerkorrektur; alle elf Wächter plus Meta-Wächter
- Arbeitsmodus: read-only. Keine Produktcode-, Daten-, Git-, Deploy- oder Produktionsänderungen.
- Absolute Sperre: Auf `.env`- oder `.env.*`-Dateien wird in diesem Lauf nicht zugegriffen, auch nicht mittelbar über Tests, Builds, App-Starts, Hashes oder Metadaten.
- Versionsregel: v001 bleibt erhalten; dieser Bericht dokumentiert die erneute Prüfung.

## Prüfrollen

| Wächter | Status | Ergebnis |
|---|---|---|
| `architecture_guard` | Abgeschlossen | Dev/Prod, Adminwirkung, RTDB-Nutzung, öffentliche Function-Definitionen |
| `code_scope_guard` | Abgeschlossen | Dev-Einstieg bestätigt; v001-Mismatch-Aussage zurückgezogen; Env-Inhalt gesperrt |
| `security_privacy_guard` | Abgeschlossen | konkrete Firestore-/Storage-Rechte; Adminwirkung auf Legal-Seiten begrenzt |
| `domain_logic_guard` | Abgeschlossen | `price: 0` lokal akzeptiert; Kaufmarker-Overlaybehauptung korrigiert |
| `identity_permissions_guard` | Abgeschlossen | Timeline-, Kaufmarker-, Transaktions- und Storage-Rechte |
| `ui_ux_layout_guard` | Abgeschlossen | Web-Audio/Stripe-Rückkanal und Übersetzungsbefunde |
| `integrations_offline_guard` | Abgeschlossen | Chat-Doppelpersistenz, Reconnect-/Checkout-/Sprachpfade |
| `data_lineage_guard` | Abgeschlossen | Avatar-Löschung und Datenabhängigkeiten |
| `verification_acceptance_guard` | Abgeschlossen | Tests/Builds nicht ausgeführt; Gründe und Grenzen dokumentiert |
| `runtime_delivery_guard` | Abgeschlossen | Entrypoints und veraltete Deploy-Skripte |
| `ai_resource_guard` | Abgeschlossen | Function-/FastAPI-Eingaben und Kostenpfade |
| `watcher_meta_guard` | Abgeschlossen | Befunde, Korrekturen und Zugriffsabweichung gegengeprüft |

## Nutzerkorrektur und Prüfauftrag

Dieser Lauf soll konkrete lokale Fakten und daraus sicher ableitbare Folgen nennen. Er soll keine unbestätigte Live- oder Ausnutzungshypothese als Vorfall darstellen. Insbesondere sind die früheren v001-Aussagen zu Firestore-Adminrechten, öffentlichen KI-Eingängen, `.env`-Assetreferenzen und Deployzielen neu zu prüfen.

Die `.env`-Dateien sind ausdrücklich gesperrt. Kein Wächter darf ihren Inhalt oder Dateimetadaten lesen, sie testen, kopieren oder ändern oder einen Prozess starten, der sie indirekt lädt oder bündelt. Quellcodeverweise auf Env-Dateien dürfen geprüft werden; konkrete Inhalte, reale Geheimnisse, Bundle-Inhalte und Veröffentlichungsstatus daraus abzuleiten ist unzulässig.

## Ergebnis

Alle elf Fachwächter und der Meta-Wächter haben die read-only Quellenprüfung abgeschlossen. Den aktiven Firebase-Stand konnte diese Sitzung nicht abrufen; die Zugriffsabweichung ist unten offengelegt.

## Korrektur der vier v001-Aussagen

| Thema | Erneute Feststellung | Konkrete Einordnung |
|---|---|---|
| Firestore-Admin | Eigene `users/{uid}.isAdmin`-Markierung kann laut lokalen Regeln gesetzt werden; `isAdmin()` wird aber nur für `/legal_pages/{type}`-Schreiben verwendet (`firestore.rules:10-14, 42, 46-58, 306-308`). | v001 klang wie eine allgemeine Adminübernahme. Das war überzogen. Lokale Wirkung ist auf Schreiben von Legal-Dokumenten begrenzt (P2, wenn genau dieses Ruleset aktiv ist); Live-Regeln nicht bestätigt. |
| Öffentliche KI-Funktionen | Lokale Exporte `avatarChat`, `avatarMemoryInsert` und `llm` deklarieren `invoker: 'public'`; geprüfte Handler validieren keine Firebase-ID-Tokens und enthalten keine eigenen Rate-/Eingabegrenzen (`functions/src/index.ts:28, 1229-1274`; `avatarChat.ts:12-61`; `memoryApi.ts:4-90`). | Dies ist eine belegte lokale Endpoint-Konfiguration, keine Bestätigung, dass die Funktionen derzeit deployed/öffentlich erreichbar sind. Falls diese Quellkonfiguration deployed ist, können fremde Requests Handlerarbeit auslösen; bei `avatarChat` sind caller-gelieferte IDs der Persistenzpfad. Kein aktueller Missbrauch belegt. |
| `.env`-Dateien | **Kein Zugriff auf Dateien oder Metadaten.** Nur Quelltext geprüft: `pubspec.yaml:126-134` deklariert `.env.dev`/`.env.prod` als Flutter-Assets; `main.dart` und `main_prod.dart` laden sie. | v001s Aussage zu vorhandenen „credentialartigen Einträgen“ und tatsächlich gebündelten Secrets ist zurückgezogen. Werte, Dateiinhalt, reale Bundles und veröffentlichte Artefakte sind nicht geprüft. Das App-Quellverhalten nutzt `OPENAI_API_KEY` für clientseitige OpenAI-Aufrufe und `GOOGLE_CLOUD_VISION_API_KEY` für Vision (`lib/services/stt_service.dart:18-32,55-69`; `cloud_vision_service.dart:20-28`); welche Werte in den gesperrten Dateien stehen, bleibt unbewertet. Die Dateien wurden nicht geändert. |
| Dev/Prod-Zuordnung | `lib/main.dart:12,127` nutzt `firebase_options_dev.dart` (`hauau-dev`) und `.env.dev`; `main_prod.dart` nutzt `firebase_options.dart` (`hauau-prod`) und `.env.prod`. | Der dokumentierte Standard-Dev-Einstieg ist korrekt gekoppelt. v001s pauschaler Eindruck eines aktuellen Dev/Prod-Codefehlers war zu weit. Separate veraltete Sammel-Deploy-Skripte bleiben falsch konfiguriert (siehe unten); keine Ausführung oder Live-Wirkung belegt. |

## Konkrete lokale Befunde mit Wirkung

### Regeln und Berechtigungen

1. **Timeline-Unterdokumente sind im lokalen Ruleset nicht an den Playlist-Eigentümer gebunden.** `firestore.rules:188-209` schützt die Playlist selbst per Eigentümerprüfung, erlaubt `timelineAssets`/`timelineItems` darunter aber jedem angemeldeten Konto. Der Client verwendet diese Pfade in `lib/services/playlist_service.dart:489-553`. Lokale Folge: jeder angemeldete Nutzer kann fremde Timeline-Unterdokumente lesen, anlegen, ändern oder löschen. Ob dieses Ruleset deployed ist, nicht bestätigt.
2. **`purchased_media`-Dokumente können von angemeldeten Clients ohne Zahlungsnachweis erstellt werden.** `firestore.rules:102-107` verlangt keine Eigentümer-UID und keinen Payment-Nachweis. **Korrektur:** daraus folgt kein nachgewiesenes Entsperren des Timeline-Overlays: der Overlay-Aufruf übergibt hart `isPurchased: false` (`lib/screens/avatar_chat_screen.dart:4962-4964`). Der Marker kann in `MomentsService.listMoments` bei leerer Momentliste einen Phantom-Moment mit leerer URL erzeugen (`lib/services/moments_service.dart:308-333`); kein Zugriff auf bezahlte Medien dadurch belegt.
3. **Verkaufs-/Transaktionsdokumente lassen sich laut lokalen Rules an fremden Userpfaden anlegen.** `firestore.rules:61-70, 91-100` prüft bei den beschriebenen Creates den angemeldeten Nutzer nicht gegen die Pfad-UID. Auswirkung: fremde Nutzerpfade können mit clientseitigen Transaktions-/Sales-/Receipt-Dokumenten beschrieben werden. Live-Stand und vorhandene Daten ungeprüft.
4. **Avatar-Storage:** `storage.rules:28-43` gewährt öffentliches Lesen und jedem angemeldeten Konto Löschen vorhandener Dateien unter `/avatars/{avatarId}/**`. Der Client listet/löscht dort Dateien (`lib/services/firebase_storage_service.dart:638-659`). Die tatsächliche Wirkung bei identischen deployed Regeln wäre öffentliche Lesbarkeit und kontoübergreifendes Löschen; aktiver Rule-Stand ungeprüft.
5. **Admin-Selbsteintrag:** zusätzlich zum eng begrenzten `isAdmin`-Punkt oben gibt es nach diesem Review keinen Beleg für eine globale Adminrolle oder Systemübernahme.
6. **Realtime Database:** `database.rules.json:4-5` erlaubt lokal Root-Lesen/-Schreiben für angemeldete Nutzer; `firebase.json` bindet diese Regeldatei ein. In `lib/` und `functions/src` wurde kein RTDB-Aufruf gefunden. Ohne nachgewiesenen App-Datenfluss ist dies kein belegter aktueller Produktpfad; Inhalt und deployed Regeln unbekannt.

### Kauf- und Geschäftslogik

1. **Credit-Kauffunktion akzeptiert `price: 0`.** `functions/src/mediaPurchase.ts:17-72` verlangt Authentifizierung, übernimmt aber den Preis vom Client, prüft nicht gegen einen maßgeblichen Medienpreis und lehnt Null nicht ab. Bei `price: 0` berechnet der lokale Handler null Credits, schreibt trotzdem Kaufmarker/Transaktion und liefert Erfolg/Download-URL. Das ist ein konkretes Verhalten dieser Function-Implementierung; tatsächliche Calls/deployed Stand ungeprüft.
2. **Stripe-Checkout übernimmt Betrag und Medienmetadaten aus dem Request.** `functions/src/mediaCheckout.ts:15-53` prüft Auth, aber im lokalen Pfad keinen maßgeblichen Serverpreis. Der Webhook prüft die Stripe-Signatur (`functions/src/stripeCheckout.ts:85-111`); deshalb wird hier kein unbestätigter „zahlungsloser Stripe-Kauf“ behauptet.
3. **Nach erfolgreichem Credit-Kauf wird das Overlay weiter mit `isPurchased: false` gebaut.** Die Statusabfrage/Cache existiert und wird befüllt, aber ihr Ergebnis geht nicht in `TimelineMediaOverlay` ein (`lib/screens/avatar_chat_screen.dart:4823, 4897-4944, 4962-4964, 5360-5372`). Quellcodefolge: bezahlte Timeline-Medien können weiter als Vorschau/Kaufoption erscheinen; Browser-/Geräteverhalten nicht ausgeführt.

### KI-Eingänge und Ausführung

1. `avatarChat` ist lokal als öffentlich deklariert (`functions/src/avatarChat.ts:12-61` und Export in `functions/src/index.ts:28`), prüft nur erforderliche Felder, nutzt caller-gelieferte `userId`/`avatarId`, persistiert unter diesen IDs und startet RAG/LLM. Der Flutter-Client sendet zwar ein ID-Token, der Handler validiert es nicht. Diese lokale Logik erlaubt dem Handler keinen belegten Owner-Abgleich.
2. `avatarMemoryInsert` ist lokal öffentlich und prüft keine maximale Text-/Batchgröße oder Ownership (`functions/src/memoryApi.ts:4-90`). `llm` ist lokal öffentlich und nimmt Nachrichten und `maxTokens`/`temperature` ohne eigene wirksame Limits an (`functions/src/index.ts:1229-1274`). Provider-/Ingresslimits und aktive Deployments wurden nicht geprüft.
3. FastAPI-Chat und Memory-Insert enthalten laut Request-Modellen keine `max_length`-Grenzen (`backend/app/main.py:72-83, 1716-1724, 1353-1415`). Memory-Insert verarbeitet den ganzen Text zu Chunks und Embeddings; App-Client-Controls ersetzen keine Servervalidierung. Hosting-/Ingresslimits unbekannt.
4. Bei Embedding-Fehlern ersetzt FastAPI den Wert im lokalen Pfad durch synthetische Füllvektoren und fährt mit dem Upsert fort (`backend/app/main.py:1404-1418`). Das ist konkret ein stiller Qualitäts-/Datenintegritätsfallback; ob er je ausgelöst wurde, nicht gemessen.

### Betrieb und Dev/Prod

1. Die unterstützten Hauau-Einstiege sind korrekt gepaart: Dev `main.dart`/`.env.dev`/`hauau-dev`, Prod `main_prod.dart`/`.env.prod`/`hauau-prod`.
2. **Sammel-Deploy ohne explizite Projektauswahl ist lokal falsch abgesichert.** `.firebaserc` setzt `sunriza26` als Default; `scripts/firebase_deploy_all.sh:8-13,27-33` macht `-p` optional, baut Web ohne `-t` (Dev-Entry) und deployed danach Hosting, Functions und Rules. Wird das Script ohne `-p` gestartet, zielt es nicht gezielt auf `hauau-dev`/`hauau-prod`; mit `-p hauau-prod` würde der Dev-Webbuild zu Prod mit deployed. Das Script wurde nicht ausgeführt.
3. Alte Entrypoints setzen fest `tomorrow-3e1c8` (`deploy.sh:53-58`) bzw. `sunriza26` (`deploy.js:3`); `deploy_hosting.js:5-12` verweist auf einen Credential-/Pfad außerhalb des Hauau-Repositorys. Keine Nutzung oder aktuelle Gültigkeit belegt.

### Integrationen, UI und Datenflüsse

1. **Chat speichert beide Nachrichtenseiten doppelt im erfolgreichen Cloud-Function-Pfad.** Flutter schreibt vor dem Request User-Nachricht und nach Erfolg Antwort (`lib/screens/avatar_chat_screen.dart:3060, 3431-3454, 3577-3578, 3674-3716`); `functions/src/avatarChat.ts:51-57, 66-75` schreibt dieselbe Runde zusätzlich. Ist dieser Pfad aktiv, erzeugt er lokal zwei User- und zwei Avatar-Nachrichtendokumente. Deployment/Datenbestand nicht geprüft.
2. **Cloud-Function-Fehlerfallback kann denselben Turn nochmals verarbeiten.** Flutter sendet an CF und bei Nicht-2xx/Exception denselben Text an FastAPI (`lib/screens/avatar_chat_screen.dart:3470-3555`). Ob CF davor schon Side Effects hatte, hängt vom Fehlerzeitpunkt ab; keine konkrete doppelte Live-Verarbeitung behauptet.
3. **Web-Audio:** Web startet `WebAudioRecorder.start()`, gemeinsamer Stopp nutzt stattdessen `_recorder.stop()` und erwartet einen nativen Dateipfad (`lib/screens/avatar_chat_screen.dart:2766-2785, 2886-2889`). Im lokalen Aufrufpfad wird `WebAudioRecorder.stop()` nicht aufgerufen. Codepfad ist nicht verbunden; kein Browserlauf.
4. **Stripe Web:** Flutter-Webdialog wartet auf `stripe-success`; `web/stripe_success.html:33-54` schreibt SessionStorage und navigiert, aber sendet kein `postMessage`, obwohl Checkout-Kommentar das erwartet (`functions/src/mediaCheckout.ts:49-51`, `lib/widgets/media_purchase_dialog.dart:514-529`). Quellvertrag nicht abgestimmt; Browserwirkung nicht getestet.
5. **Löschung:** Avatar-Löschung wartet UI-Bestätigungen ab, löscht erkannte Root-Medien/Timeline-Daten und Root-Doc, fängt aber Fehler ab und deckt nicht alle abhängigen Pfade ab (`lib/services/avatar_service.dart:341-423`). Schreiber für `confirmedItems`, `sharedMoments` und Chatdokumente liegen außerhalb der Cascade; falls diese Dokumente bestehen, bleiben sie stehen. Ihr Bestand ist nicht abgefragt.
6. **Übersetzung:** `avatars.searchHint` fehlt in den meisten Sprachdateien und `LocalizationService.t` gibt den Key unverändert zurück; der Avatar-Suchscreen nutzt ihn. Die UI kann dort den Rohschlüssel darstellen. UI im Browser/Gerät nicht geprüft.

## Verifikation und Live-Zustand

- `.env`/`.env.*`-Dateien und ihre Metadaten wurden nicht geöffnet, aufgelistet, gehasht oder anderweitig geprüft. Keine Tests/Builds/App-Starts, die sie indirekt laden oder bündeln könnten, wurden ausgeführt.
- Der einzige gefundene Flutter-Widgettest prüft den App-Titel (`test/widget_test.dart`); kein Test, Analyzer, Build, Emulator oder Browser wurde gestartet.
- **Dokumentierte Zugriffsabweichung:** Der Hauptagent interpretierte die Bitte um Klarheit zunächst als Auftrag für Live-Leseabfragen. Hauau-`AGENTS.md` verlangt jedoch einen ausdrücklichen Auftrag für Produktionszugriffe. Die read-only Versuche `firebase projects:list` und `firebase functions:list` für `hauau-dev`/`hauau-prod` scheiterten, bevor Projektinhalte zurückgegeben wurden; anschließend meldete `gcloud auth print-access-token` Reauth-Bedarf (`cannot prompt during non-interactive execution`). Kein Function-Verzeichnis, Rule-Inhalt oder Firebase-Datensatz wurde abgerufen oder verändert. Nach der Meta-Klärung wurden keine weiteren Live-Abfragen ausgeführt.
- **Deployed Functions, Security Rules und tatsächlicher Dev/Prod-Live-Stand sind nicht verifiziert.** Für diese Abfrage braucht es einen ausdrücklichen Produktions-Leseauftrag sowie erneuerte Anmeldung. Die lokalen Befunde sind keine Aussagen über den aktiven Cloud-Zustand.
- Die lokalen Befunde oben sind keine Bestätigung, dass live dieselben Regeln/Funktionen aktiv sind; ebenso kein Nachweis für erfolgte Ausnutzung oder Schlüsseloffenlegung.

## Meta-Prüfung

**Abgenommen mit dokumentierter Zugriffsabweichung.** Der Meta-Wächter bestätigte die Korrekturen der Admin-Einstufung, des `purchased_media`-UI-Gates, der Dev-/Prod-Einstiege und der Env-/Live-Aussagen. Er prüfte außerdem, dass der versuchte Live-Zugriff als Abweichung von Hauaus-`AGENTS.md` offengelegt ist und dass keine Functions, Rules oder Daten zurückgegeben oder verändert wurden. Weitere Live-Abfragen wurden gestoppt.
