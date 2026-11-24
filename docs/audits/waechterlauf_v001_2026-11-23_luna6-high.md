# Hauau-Wächterlauf v001

- Status: **ABGESCHLOSSEN – statische, read-only Codeprüfung**
- Datum: 2026-11-23 (Europe/Berlin)
- Modell: GPT-6 Luna
- Denktiefe: high
- Umfang: gesamtes gepflegtes Hauau-Repository; Architektur, Strategie, Code, UI/UX, Datenquellen, Integrationen, Rechte, Betrieb und Wechselwirkungen
- Arbeitsmodus: lesende Prüfung; keine Code-, Daten-, Git-, Deploy- oder Produktionsänderungen
- Versionsregel: Dieser Lauf bleibt unverändert unter `v001`; ein späterer Lauf erhält eine neue Versionsdatei.

## Prüfrollen

| Rolle | Status | Befunde |
|---|---|---|
| `architecture_guard` | Abgeschlossen | 4 Architektur-/Flussbefunde, 1 Nebenbefund |
| `code_scope_guard` | Abgeschlossen | 6 Code-/Webpfadbefunde; Browser-/Laufzeitwirkung UNVERIFIED |
| `security_privacy_guard` | Abgeschlossen | 16 lokale Sicherheitsbefunde; Remote-Status ungeprüft |
| `domain_logic_guard` | Abgeschlossen | 5 Kauf-/Entitlement-Befunde |
| `identity_permissions_guard` | Abgeschlossen | 7 Rechte-/Datenintegritätsbefunde; Remote-Status ungeprüft |
| `ui_ux_layout_guard` | Abgeschlossen | 4 UI-/Lokalisierungsbefunde; visuelle Ansicht UNVERIFIED |
| `integrations_offline_guard` | Abgeschlossen | 5 Integrations-/Offline-Befunde; Runtime UNVERIFIED |
| `data_lineage_guard` | Abgeschlossen | 5 Datenfluss-/Löschbefunde; Produktionsdaten UNVERIFIED |
| `verification_acceptance_guard` | Abgeschlossen | Prüfumfang dokumentiert; Tests/Builds nicht ausgeführt |
| `runtime_delivery_guard` | Abgeschlossen | 5 Betriebs-/Deploybefunde; Zielzustand UNVERIFIED |
| `ai_resource_guard` | Abgeschlossen | 6 KI-/Ressourcenbefunde; Live-/Kostenstatus UNVERIFIED |
| `watcher_meta_guard` | Abgeschlossen | Konsistenz, Vollständigkeit, Prioritäten und Prüfgrenzen abschließend gegengeprüft |

## Abdeckungsmatrix

Das gepflegte Flutter-`lib/` ist Teil der Prüfung. Die lokale Dateityp-Inventur umfasste 157 Dart-, 73 JSON-, 59 Markdown-, 48 PNG-, 43 Python-, 33 JavaScript-, 26 TypeScript-, 12 Web-HTML-, 9 MP4- sowie 12 JPG/JPEG-Dateien. CSS-Dateien wurden nicht gefunden. Die Bild-/Video-Assets wurden nur nach Dateityp inventarisiert, nicht visuell geprüft.

| Bereich | Tatsächlich gelesene/abgeglichene Pfade | Prüfgrenze |
|---|---|---|
| Flutter/App, Übersetzung, UI | `lib/` (Screens, Services, Widgets, Bootstrap, Web-Audio-Aufrufer), `assets/lang/*.json`, `pubspec.yaml`, `test/widget_test.dart` | Quelltextreview; kein Browser-, Simulator- oder Gerätecheck |
| Firebase/TypeScript/AI | `functions/src/` inkl. Chat, Memory, RAG, Kauf-/Webhookpfade; Functions-Manifeste; relevante FastAPI-Aufrufer | Kein Build, Emulator, Provider- oder Deploytest |
| Python/Backend | `backend/main.py`, `backend/app/` (Chat, Insert, Chunking), Bithuman-Servicepfade und Launcher | Kein Serverstart oder Netzwerkaufruf |
| Daten-/Zugriffsregeln | `firestore.rules`, `database.rules.json`, `storage.rules`, `firestore.indexes.json`, `firebase.json` | Lokale Regeln; veröffentlichter Firebase-Stand UNVERIFIED |
| Web/HTML/JS/Hosting | alle `web/*.html`, `web/stt_recorder.js`, `web/manifest.json`, `assets/legal/*.html`, `firebase.json`, zugehörige Dart-Interop-, Checkout- und Legal-Call-Sites | Kein Browserlauf; Hosting, externe Links und echte Erreichbarkeit UNVERIFIED |
| Betrieb/Deploy/Container | Deploy-Skripte, `.firebaserc`, Compose- und Flutter-Dockerpfade, zugehörige READMEs | Kein Shell-/Git-Deploy, Containerstart oder Remote-Aufruf |
| Generierte Ausgaben | `functions/lib/`, `orchestrator/dist/`, `build/`, `.dart_tool/`, `.venv/`, `node_modules/` aus dem aktiven Quellinventar ausgeschlossen | Generierte/dependency Dateien nicht als gepflegter Quellcode bewertet |

Die Inventur und Web-Aufruferverfolgung deckten konkrete Hauau-Webpfade ab; nicht jede Datei wurde visuell oder zur Laufzeit ausgeführt. Details zu den Web-Audio- und Stripe-Rückkanälen stehen im Code-Scope-Abschnitt.

## Vorgeschichte und Prüfgrenzen

Vor dem vollständigen Lauf fiel bei einer gezielten lokalen Sichtung auf, dass `firebase.json` eine RTDB-Regeldatei einbindet und diese Datei im obersten Regelknoten authentifizierten Lese-/Schreibzugriff enthält. Das ist hier zunächst eine **zu prüfende lokale Konfiguration**, keine Feststellung über aktive Laufzeitnutzung oder veröffentlichte Firebase-Regeln. Der Remote-Zustand wird in diesem Lauf nicht abgefragt.

Ein Paket, eine Regeldatei oder ein lokaler Deploymentpfad allein beweist keinen aktiven oder veröffentlichten Zustand. Jeder Wächter muss Nutzung, Aufrufer und Beleglage getrennt bewerten. Hauaus bestehende Limits und fachliche Regeln dürfen nicht geändert werden.

## Ergebnisübersicht

Elf Fachwächter und der Meta-Wächter haben den statischen, read-only v001-Lauf abgeschlossen. Die auffälligsten lokal belegten Risiken betreffen mögliche Selbstvergabe der Adminrolle in Firestore-Regeln, öffentliche KI-/Memory-Eingänge ohne erkennbare Authentifizierung oder Eingabegrenzen, Client-Env-Dateien als Flutter-Assets sowie widersprüchliche Deployziele. **Keiner dieser Befunde belegt für sich, dass ein entsprechender Dienst oder Schlüssel aktuell live, ausgenutzt oder veröffentlicht ist.** Laufzeit-, Browser-, Emulator-, Build-, Provider- und Live-/Deployment-Zustände bleiben `UNVERIFIED`; Fehlerfreiheit wird nicht behauptet.

## Zusammengefasste Gesamtbefunde

Die folgenden lokalen Codebefunde fassen die wichtigsten Querbezüge zwischen den Prüffeldern zusammen. Secret-Werte werden nicht dokumentiert.

1. **HOCH – Secret-Präfix wird geloggt.** `backend/bithuman_service_clean.py:110` gibt `API_SECRET_CACHE[:10]` im Figure-Erstellungspfad über `print` aus. Der Secret-Wert wurde nicht gelesen oder ausgegeben. Siehe den zusammengeführten Security-Befund Nr. 7.
2. **HOCH–KRITISCH, falls gültig – Secret ist im Launcher hart codiert.** `start_avatar_service.sh:6-7` enthält eine feste `BITHUMAN_API_SECRET`-Zuweisung; ein referenzierter externer Pfad wurde nicht geöffnet. Gültigkeit, Verbreitung und tatsächliche Nutzung sind UNVERIFIED. Siehe Security-Befund Nr. 6.
3. **HOCH – Zwei Chat-/RAG-Pfade haben unterschiedliche Auswahl- und Speicherlogik.** `lib/screens/avatar_chat_screen.dart:3479-3550` ruft zuerst die Firebase Function `/avatarChat` auf und verwendet FastAPI `/avatar/chat` nur als Fehlerfallback. Die Cloud Function und FastAPI haben eigene RAG-/Chatpfade und Persistenzlogik. Ob beide Pfade absichtlich verschieden sind und welcher im Livebetrieb genutzt wird, ist UNVERIFIED.
4. **HOCH – Pinecone-Insert und -Suche können unterschiedliche Indizes verwenden.** Der Cloud-Function-Memory-Insert kann den per-avatar-Index wählen (`functions/src/memoryApi.ts:35-48`); der CF-RAG-Suchpfad sucht laut lokalem Code im Basisindex (`functions/src/pinecone_service.ts:28-36, 256-270`). Effektive Runtime-Konfiguration und Datenbestand sind UNVERIFIED.
5. **MITTEL–HOCH – Endpoint- und Serviceverträge sind uneindeutig.** Chat und Memory-Inserts verwenden verschiedene konfigurierte API-Bases und parallele Cloud-Function-/FastAPI-Routen. Tatsächliches externes Routing und Dev-/Prod-Zuordnung wurden nicht live geprüft.
6. **MITTEL – Architekturunterlagen beschreiben unterschiedliche aktive Pfade.** `README.md` beschreibt Firebase Functions als Hauptarchitektur, `brain/docs/architecture.md` (Stand 2025) beschreibt FastAPI/separates chatAgent; der lokale Code enthält mehrere Dienste. Der produktive Dienstplan ist UNVERIFIED.
7. **MITTEL–HOCH – Launcher verweisen auf einen veralteten Projektpfad außerhalb des aktuellen Repositorys.** `start_avatar_service.sh` und `start_bithuman_backend.sh` können dadurch Venv/Code aus einem anderen Checkout erwarten. Ausführung wurde nicht versucht.
8. **MITTEL / UNVERIFIED – Compose-Frontend startet zusätzlich ein als veraltet dokumentiertes Backend.** `docker-compose.yml`, `flutter.dockerfile` und `backend/README_MODAL.md` deuten auf einen alten Startpfad, der die Containerverfügbarkeit beeinflussen kann, falls Compose noch genutzt wird.
9. **MITTEL / UNVERIFIED – CommonJS-/ESM-Abhängigkeit in Firebase Functions.** TypeScript wird als CommonJS kompiliert, während `node-fetch` v3 ESM-only ist und generierte Ausgaben `require("node-fetch")` enthalten. Es wurden kein Node-Prozess und kein Build gestartet; tatsächlicher Runtime-Fehler ist nicht belegt.
10. **Nebenbefund – Env-Validator-Vertrag widerspricht Kommentar.** `lib/main.dart:81-90, 135-153` beschreibt hartes Fehlschlagen bei fehlenden Env-Keys, während der Validator lokal nur loggt und nicht stoppt. Laufzeitwirkung ungeprüft.

### Zuerst live zu verifizierende Punkte

- Secret in Launcher und Secret-Logging zuerst mit den übrigen Wächtern auf Reichweite und Hauau-Nutzung abgleichen; keine Werte ausgeben und keine Rotation/Änderung ohne Nutzerauftrag ausführen.
- Danach Chat-/RAG- und Pinecone-Source-of-Truth-Pfade zusammenführen und anhand lokal belegbarer Konfiguration bewerten.
- Veraltete Launcher-/Compose-/Runtime-Pfade nur dann als aktive Fehler einstufen, wenn aktuelle Hauau-Aufrufer und Betriebsanforderungen dies belegen.

### Security-Befunde (Security-Guard)

Alle folgenden Punkte beruhen auf lokalem Code bzw. lokalen Regeln. Firebase-/Cloud-Deployment und echte Nutzung wurden nicht geprüft.

1. **P1, falls deployed – Firestore-Admin-Selbsterhöhung.** `firestore.rules:10-14, 41-58, 305-309`: `isAdmin()` beruht auf `users/{uid}.isAdmin`; der Nutzer kann sein eigenes User-Dokument laut Create-/Update-Regeln setzen, ohne dass das Adminfeld gesperrt ist. Das könnte Zugriff auf Admin-Schreibpfade geben.
2. **P1, falls deployed – öffentliche Avatar-Chat-Function ohne Nutzerbindung.** `functions/src/avatarChat.ts:12-17, 27-75, 100-108`: öffentlich aufrufbar; kein Auth-/App-Check oder Abgleich von `userId` mit Aufrufer gefunden. Request bestimmt die fremde Chat-ID/Persistenz und löst RAG-/LLM-Arbeit aus.
3. **P1, falls deployed – öffentlicher Memory-Insert.** `functions/src/memoryApi.ts:4-11, 21-62`: öffentliche Function prüft erforderliche Felder, aber lokal keine Auth-/Ownership-Prüfung oder Inhaltsgrößenbegrenzung; Request bestimmt Index/Namespace und schreibbare Inhalte.
4. **P1, falls deployed – öffentlicher LLM-Proxy.** `functions/src/index.ts:1229-1265`: öffentliche HTTP-Function mit `OPENAI_API_KEY`; kein Auth/App-Check gefunden. Request kontrolliert Messages und Kostenparameter ohne erkennbares wirksames Limit.
5. **P1, falls deployed – Realtime Database Root-Freigabe.** `database.rules.json:4-5`; `firebase.json` bindet diese Regeldatei ein, `scripts/firebase_deploy_all.sh:27` nennt `database` im Deployziel. Elternfreigaben können durch Kindregeln nicht eingeschränkt werden. Deployed Status UNVERIFIED.
6. **HOCH–KRITISCH, falls gültig/geteilt – fest codiertes API-Secret.** `start_avatar_service.sh:6-7` enthält `BITHUMAN_API_SECRET`; der Wert wurde weder ausgegeben noch dokumentiert. Ob gültig, geteilt oder in Git-Historie enthalten: UNVERIFIED.
7. **P2 – Secret-Präfix im Log.** `backend/bithuman_service_clean.py:110` druckt bis zu zehn Anfangszeichen von `API_SECRET_CACHE`; weitere direkte Ausgaben desselben Caches wurden im gezielten Service-Scan nicht bestätigt. Mögliche SDK-Ausnahmelecks nicht bestätigt.
8. **P2, falls deployed – öffentliche Storage-Pfade.** `storage.rules:28-29, 64-67` gewähren lokale öffentliche Leserechte für Avatar-Inhalte bzw. User-Uploads; `:94-98` erlaubt jedem authentifizierten Nutzer Schreiben unter `/public/**`. Die Sensitivität realer Inhalte und der Deploystatus sind UNVERIFIED.
9. **P2, falls erreichbar – Python-HTTP-Endpunkte ohne erkennbare Auth.** `backend/main.py:13-22, 62-64, 131-152`: Wildcard-CORS, `/generate-dynamics` und `/trim-video` ohne erkannte Auth-Middleware; `trim-video` lädt eine frei gelieferte URL ohne erkannte Host-/Größenbegrenzung und loggt die URL. Netzexposition UNVERIFIED.
10. **P2, falls deployed – zu breite Firestore-Unterpfade.** `firestore.rules:61-70, 102-107, 191-210` scheinen bestimmten authentifizierten Nutzern Schreiben/Lesen ohne Owner-UID-Abgleich zu erlauben (Transactions/Sales, purchased_media und Timeline-Bereiche). Absicht und tatsächliche Datenzuordnung UNVERIFIED.
11. **P2 – sensible Requestdaten können in Logs landen.** `functions/src/index.ts:75-77, 92` loggt lokal vollständige Request-Header bzw. Textanfänge; `backend/main.py:147` loggt vollständige Video-URL. Enthaltene Tokens/Inhalte sind nicht ausgewertet worden.
12. **UNVERIFIED – lokale Secret-Dateien vorhanden.** Dateinamen wurden inventarisiert, Inhalte nicht gelesen. Zur Flutter-Asset-Paketierung von `.env.dev`/`.env.prod` siehe Runtime-Befund Nr. 1. Ob konkrete Builds oder veröffentlichte Pakete die Dateien enthalten, ist UNVERIFIED; zusätzliche lokale `.env`-Dateien beweisen keine Auslieferung.
13. **P1, falls erreichbar – HTTP-Funktion für Livevideo ohne erkennbare Auth-Prüfung.** `functions/src/index.ts:64-73` startet TTS-/Lipsync-Arbeit mit langer Laufzeit und hoher Speicherzuweisung; derselbe Pfad loggt Header, Textpräfixe und eine mehrtägige Signed URL (`:75-77, 92, 145-174`). IAM-/Deployment-Erreichbarkeit UNVERIFIED.
14. **P2, falls Regeln deployed – User kann eigene Kauf-/Entitlement-Felder ändern.** `firestore.rules:72-88` erlaubt laut lokalem Code weitreichendes Update/Delete eigener Moment-Dokumente; `:101-107` erlaubt `purchased_media`-Create ohne belegten Avatar-/Owner-Abgleich. Ob Clientlogik diesen Feldern vertraut und ob Regeln deployed sind: UNVERIFIED.
15. **P2, falls Regeln deployed – Storage-Ownership ist in mehreren Pfaden weit.** Zusätzlich zu Avatar-/Uploadleserechten (`storage.rules:28-29, 64-67`) finden sich Chat-Dateien ohne lokal erkennbaren Teilnehmerabgleich (`:78-81`) sowie Schreibrechte für `/legal_pages/**` und `/public/**` durch angemeldete Nutzer (`:84-98`). Eine Delete-Regel unter Avatarpfaden scheint jedem angemeldeten Nutzer das Löschen vorhandener Dateien zu erlauben (`:37-43`). Inhaltssensitivität und Deploystatus UNVERIFIED.
16. **P2, falls Rules deployed – Timeline-Daten ohne Avatar-/Owner-Bindung.** `firestore.rules:191-209` gewährt lokal authentifizierten Nutzern allgemeines Lesen/Schreiben für Timeline-Assets/-Items; Services akzeptieren Avatar-/Playlist-IDs und können die Bereiche ersetzen/löschen. Tatsächliche Nutzung und Deploystatus UNVERIFIED.

### Fachlogik-Befunde (Domain-Logic-Guard)

1. **P1, falls Function deployed – Kaufpreis und Medienidentität vom Client.** `functions/src/mediaPurchase.ts:19-38, 49-119, 135-180` prüft lokal Preisformat, verifiziert aber nicht erkennbar den autoritativen Medienpreis/Eintrag gegen Avatar-/Owner-Daten. Ein veränderter Request könnte zu falschem Preis, Nullkauf oder beliebigen Metadaten führen. Stripe-Pendant `functions/src/mediaCheckout.ts:25-60` übernimmt Clientbetrag/Metadaten. Deployment und Schemaintention UNVERIFIED.
2. **P1, falls Function deployed – Credit-Käufe nicht idempotent.** `functions/src/mediaPurchase.ts:49-119` prüft lokal keine vorhandene Entitlement-/Request-ID, obwohl ein Retry Balance erneut belasten kann. Laufzeit-Retryverhalten UNVERIFIED.
3. **P1/P2, falls deployed – Stripe-Erfolg setzt offenbar nicht den UI-Kaufmarker.** `functions/src/mediaCheckout.ts:107-181` schreibt laut lokalem Pfad Transaktion/Moment; `purchased_media` wird dort nicht gesetzt. Das UI prüft diesen Marker (`lib/screens/avatar_chat_screen.dart:4908-4928`), wodurch der Stripe-Kauf weiter gesperrt erscheinen könnte. Webhookzustand UNVERIFIED.
4. **P2, falls aufrufbar – Bundle-Kauf widerspricht lokalen Rules.** `lib/services/media_purchase_service.dart:147-205` schreibt clientseitig Credits und Bundle-Marker; `firestore.rules:42-61, 102-107` scheinen diese Writes/Felder/Zeitstempel zu verbieten. Keine Call-Site von `purchaseMediaBundle` gefunden; Erreichbarkeit UNVERIFIED.
5. **P2 – Moment-Erstellungsfehler wird nach Belastung verschluckt.** `functions/src/mediaPurchase.ts:124-194` führt Moment-Erstellung nach Credit-/Entitlement-Schreibvorgang aus, schluckt Fehler und liefert dennoch `momentCreated: true`; der Client meldet Erfolg. Fehlerhäufigkeit und Laufzeitverhalten UNVERIFIED.

### Identity-/Berechtigungsbefunde (Identity-Guard)

Alle Punkte beziehen sich auf lokale Rules/Services. Veröffentlichten Firebase-Stand und echte Daten wurden nicht geprüft.

1. **P1, falls deployed – Adminrolle aus eigenem User-Dokument setzbar.** `firestore.rules:42` erlaubt lokal das eigene User-Dokument anzulegen; Update-Schranken (`:46-58`) sperren `isAdmin` nicht. `isAdmin()` liest genau dieses Feld (`:10-13`) und es autorisiert Legal-Page-Schreiben (`:306-308`); der Client nutzt denselben Anspruch (`lib/services/legal_service.dart:66`).
2. **P1, falls deployed – RTDB-Root für alle angemeldeten Nutzer les-/schreibbar.** `database.rules.json:4-5` gewährt Root-Zugriff; Kindregeln können ihn nicht einschränken. Direkte RTDB-Aufrufe in `lib` und `functions/src` wurden nicht gefunden; aktive Nutzung und Deployment UNVERIFIED.
3. **P1, falls deployed – fremde Verkaufs-/Transaktions-/Kaufdaten anlegbar.** `firestore.rules:61-70, 90-106` erlaubt lokale Creates in Transactions/Sales/Receipts/`purchased_media` ohne verlässlichen Abgleich der Pfad-UID mit dem angemeldeten Nutzer.
4. **P1, falls deployed – Playlist-Unterdaten umgehen Besitzerprüfung.** `firestore.rules:191-209` macht `timelineAssets`/`timelineItems` allgemein für Angemeldete zugänglich; Parent-Playlist prüft dagegen Besitzer (`:188-189`). `lib/services/playlist_service.dart:489-553` kann diese Unterdaten über übergebene Avatar-/Playlist-IDs verändern/löschen.
5. **P1, falls deployed – Avatar-Dateien öffentlich und fremd löschbar.** `storage.rules:28-29, 37-55` erlaubt öffentliches Lesen; die Löschregel scheint jedem angemeldeten Nutzer das Löschen vorhandener Avatar-Dateien zu gestatten. Client-Löschpfad in `lib/services/firebase_storage_service.dart:638-659`.
6. **P2, falls deployed – Bundle-Kauf-Client passt nicht zu Rules.** Direkte Credit-Änderung, nicht erlaubtes `bundleTransactionId` und Timestamp/Integer-Abweichung (`lib/services/media_purchase_service.dart:167-205`, `firestore.rules:42-61, 101-107`) deuten auf abgewiesenen Batch; produktive Aufrufbarkeit UNVERIFIED.
7. **UNVERIFIED – Accountlöschung räumt lokale Subcollections/Avatare/Storage nicht erkennbar mit auf.** `lib/services/auth_service.dart:277` löscht laut lokalem Pfad User-Hauptdokument und Auth-Account; Aufrufer/UI-Nutzung nicht gefunden.

### UI-/UX-Befunde (UI-UX-Guard)

1. **P2 – Fehlende Übersetzungsschlüssel erscheinen als Rohschlüssel.** `assets/lang/en.json` enthält `avatars.searchHint`; 35 andere Sprachdateien enthalten diesen Schlüssel nicht. `LocalizationService.t` liefert bei fehlendem Key den Key selbst (`lib/services/localization_service.dart:15-23`); Avatar-Suche rendert ihn (`lib/screens/avatar_list_screen.dart:374-379`). Sechs weitere fehlende Gallery-Schlüssel benötigen noch Call-Site-Nachweis.
2. **P2 – Tamil-Unterstützung widersprüchlich.** `lib/main.dart:197-235` nennt `ta` als unterstützt, aber `assets/lang/ta.json` fehlt und `LanguageScreen.supported` (`lib/screens/language_screen.dart:196+`) führt Tamil nicht. Gespeicherte `ta`-Auswahl kann App-Texte auf Englisch und Plattformtexte in Tamil mischen.
3. **P2 – Navigationslabels sehr klein.** Fünf Ziele in `lib/widgets/avatar_bottom_nav_bar.dart:37-80` verwenden Label-Schriftgröße 8 px (`:120`); mögliche Lesbarkeits-/Verwechslungsprobleme. Nur Codeprüfung, keine Gerätesicht.
4. **P2 – Wichtige Zahlungs-/Playlist-Abläufe haben fest codiertes Deutsch.** Beispiele: `lib/screens/payment_overview_screen.dart:118-188`, `lib/screens/playlist_scheduler_screen.dart:156-215, 690-740, 823-830`. Bei anderen ausgewählten Sprachen bleiben Teile dieser Flows deutsch.

Visuelle Browser-/Geräteprüfung wurde nicht ausgeführt; sichtbare Laufzeitwirkung außerhalb der statisch klar belegten Texte/Schriftwerte bleibt `UNVERIFIED`.

### Web-/Browserpfad-Befunde (Code-Scope-Guard – Ergänzung)

1. **P2-Kandidat – Web-Audio-Start und -Stopp verwenden unterschiedliche Recorder.** `web/index.html:55` lädt `web/stt_recorder.js`; die JS-Funktionen sind in `lib/helpers/web_audio_recorder.dart:6-13` deklariert. `lib/screens/avatar_chat_screen.dart:2766-2785` startet im Web `WebAudioRecorder.start()`, aber der gemeinsame Stopp-Pfad ruft `:2886-2889` `_recorder.stop()` auf, erwartet einen nativen Dateipfad und verzweigt nicht zu `WebAudioRecorder.stop()`. Der JS-Stop wird laut lokaler Aufrufsuche nirgends aufgerufen. Browserwirkung UNVERIFIED.
2. **P2-Kandidat – Stripe-Web-Checkout hat keinen erkennbaren Erfolg-Rückkanal zum Dialog.** `functions/src/mediaCheckout.ts:49-51` beschreibt `postMessage`; der Flutter-Web-Dialog lauscht auf `stripe-success` (`lib/widgets/media_purchase_dialog.dart:514-529`). `web/stripe_success.html:33-54` schreibt dagegen SessionStorage und navigiert nach Hause, sendet aber kein `postMessage`. Die URL-Erkennung ist mit dem mobilen InAppWebView-Pfad verbunden (`:654-684, 774-789`), nicht als gleichwertiger Web-iframe-Callback belegt. Browserwirkung und mögliche andere Handler UNVERIFIED.
3. **Beobachtung ohne Defekturteil:** `web/imprint.html` und `web/impressum.html` sind lokal inhaltlich gleich; die Web-/App-Rechtsinhalte sind getrennte Kopien und `assets/legal/*.html` sind Platzhalter. App-Drawer-Routen führen zu Widgets unter `lib/widgets/legal/`; ein aktiver Aufrufer der dynamischen Legal-Service-Kette wurde nicht gefunden. Externe Links und Firestore-Inhalte UNVERIFIED.

### Integrations- und Offline-Befunde (Integrations-Guard)

1. **P1, falls Cloud Function erfolgreich antwortet – doppelte Chatpersistenz möglich.** Flutter speichert User- und Avatar-Nachricht (`lib/screens/avatar_chat_screen.dart:3060, 3578, 3674-3716`); `functions/src/avatarChat.ts:51-57, 66-75` speichert dieselbe Runde ebenfalls. Bei erfolgreichem CF-Pfad könnten pro sichtbarer Runde doppelte Dokumente entstehen; tatsächlicher Funktionspfad und Datenbestand UNVERIFIED. Das ist ein Persistenzrisiko bei Erfolg und getrennt vom KI-Fallbackrisiko unten.
2. **P1/P2 – LiveKit-Reconnect kann den dynamisch erhaltenen Token verlieren.** `lib/services/livekit_service.dart:137-145` gibt einen Token zur Laufzeit zurück; Reconnect liest lokal `LIVEKIT_URL`/`LIVEKIT_LAST_TOKEN` aus dotenv. Der Token wird in diesem Pfad nicht gespeichert; Retry-Verhalten und Laufzeitfehler UNVERIFIED.
3. **P2 – parallele Sprach-/Lipsync-Pfade.** CF `/speak`, Flutter `_lipsync.speak`, `StreamingStrategy.speak` mit HTTP/WS sowie Orchestrator-WS können dieselbe Sprachaktion abdecken. Ob Deployments getrennte Zuständigkeiten haben oder Ton doppelt ausgelöst wird, ist UNVERIFIED.
4. **P2, abhängig von URL-Konfiguration – Pinecone-Fallback kann auf falsche API-Routen zeigen.** Basis-URL-Fallback und angehängte FastAPI-Pfade passen nicht offensichtlich zu den exportierten Function-Endpunkten. Effektive `.env`-URLs wurden nicht gelesen; tatsächliches Routing UNVERIFIED.
5. **P2 – Firestore Offline-Persistenz ist explizit deaktiviert.** `lib/main.dart:100-104`; Offline-Verhalten wurde nicht ausgeführt oder auf einem Gerät geprüft.

### Datenfluss- und Löschbefunde (Data-Lineage-Guard)

1. **MITTEL – Avatar-Löschung kann verwaiste Daten hinterlassen.** `lib/services/avatar_service.dart:341-423` löscht erkannte Medien-/Playlistdaten und Root-Dokument, aber mehrere ältere Unterpfade/Referenzen werden nicht erkennbar mitgelöscht; Pinecone-Bereinigung läuft asynchron und Storage-Fehler werden teils unterdrückt. Ob entsprechende Remote-Daten bestehen: UNVERIFIED.
2. **MITTEL – Kontolöschung löscht laut lokalem Ablauf nur Hauptdokument und Auth-Konto.** `lib/services/auth_service.dart:276-285`; Subcollections, Storage-Objekte und nutzerbezogene Chats/Facts werden nicht rekursiv erkennbar bereinigt. Remote-Bestand UNVERIFIED.
3. **MITTEL – Avatar-Metadaten liegen in getrennten Hierarchien.** Kanonischer Service nutzt `avatars/{id}`; Chat und Shared-Moments lesen/schreiben zusätzlich `users/{uid}/avatars/{id}`. Ein synchronisierender Writer wurde nicht gefunden; Create-Allowlist und Chatfelder können auseinanderlaufen (`firestore.rules:219-260`). Bestehende Daten UNVERIFIED.
4. **MITTEL – mehrere Medien-/Moment-Lebenszyklen.** Legacy-URL-Sammlungen, Avatar-Mediendokumente, Storage-Objekte und nutzerbezogene Momentkopien werden über unterschiedliche Clients/Functions angelegt und bereinigt. Teilfehler können verwaiste Objekte oder URL-only-/Datei-ohne-Dokument-Zustände erzeugen; reale Häufigkeit und Daten UNVERIFIED.
5. `firestore.indexes.json` enthält zwei zusammengesetzte Indizes. Kein fehlender Index aus dem lokalen Manifest abgeleitet; veröffentlichter Indexstand UNVERIFIED.

### Runtime-, Secret- und Deployment-Befunde (Runtime-Delivery-Guard)

1. **KRITISCH/P1-Kandidat – Env-Dateien mit credentialartigen Einträgen werden als Flutter-Assets gebündelt.** `pubspec.yaml:126-134` listet `.env.dev` und `.env.prod`; `lib/main.dart:80-83, 127-132` und `lib/main_prod.dart:4-8` laden sie clientseitig. Werte wurden nicht gelesen. Gültigkeit und bereits ausgelieferte Builds UNVERIFIED; sämtliche nicht-öffentlichen Schlüssel in gebündelten Dateien wären aus einem Clientpaket auslesbar.
2. **HOCH/P1-Kandidat – Deployziele und Build-Auswahl sind widersprüchlich.** `.firebaserc` defaultet auf `sunriza26`; `deploy.sh` nennt `tomorrow-3e1c8`; andere Skripte erlauben Deployment ohne explizites Projekt und bauen den Dev-Entry. Lokale Projektauswahl in `firebase.json` nennt dagegen `hauau-dev`/`hauau-prod`. Keine Skripte ausgeführt; Remote-Ziel und veröffentlichter Stand UNVERIFIED.
3. **HOCH – weitere alte Deploy-Entrypoints.** `deploy.js` fixiert `sunriza26`; `deploy_hosting.js` enthält absoluten Pfad außerhalb des Repositories und eine fremde Site-ID. Nicht ausgeführt; aktuelle Nutzbarkeit UNVERIFIED.
4. **MITTEL – Compose-/Recovery-Pfad wirkt inkonsistent.** Compose erwartet Root-`.env`, der Orchestrator erwartet u.a. `ELEVENLABS_API_KEY`; kein Healthcheck/ready-Abgleich; README empfiehlt `down -v`. Nutzung und Datenpersistenz nicht getestet; `livekit:latest` ist nicht versioniert.
5. **MITTEL – keine lokale Backup-/Rollback-Abnahme für gebündelte Firebase-Deploys gefunden.** `scripts/firebase_deploy_all.sh` umfasst Hosting, Functions, Firestore/Storage/RTDB-Regeln und Indizes; ein expliziter Backup-/Rollbackablauf ist in den geprüften lokalen Pfaden nicht dokumentiert. Remote-Backups/Monitoring UNVERIFIED.

### KI- und Ressourcenbefunde (AI-Resource-Guard)

Die offenen KI-Endpunkte überschneiden sich mit den Security-Befunden oben; hier sind sie für Kosten, Eingabemengen und Folgelasten zusammengeführt.

1. **HOCH, falls öffentlich deployed – KI-Endpunkte haben lokal keine wirksamen Eingabe-/Kostenlimits.** `functions/src/index.ts:1229-1270` exportiert `llm` öffentlich und prüft lokal weder Auth/Rate-Limit noch Nachrichtenlänge/-anzahl; `maxTokens` und `temperature` sind nicht sinnvoll begrenzt. `functions/src/avatarChat.ts:12-60` prüft Message/IDs nur auf Vorhandensein und kann RAG-/Mistral-Aufrufe, zwei Pinecone-Suchen sowie bei wenig Kontext parallele Wikipedia-/Google-CSE-Aufrufe auslösen (`functions/src/rag_service.ts:50-138, 227-270`). Erreichbarkeit, Providerquoten und reale Kosten UNVERIFIED.
2. **HOCH, falls FastAPI erreichbar – beliebig große Chat-/Memory-Eingaben entfalten mehrere AI-/Vektoroperationen.** `backend/app/main.py:72-83, 1353-1415, 1716-1724` setzt lokal keine Text-Maximallänge für Insert-/Chatdaten; Chunking-Overrides sind nicht erkennbar bereichsbegrenzt (`backend/app/chunking.py:13-69, 71-104`). Ein langer Text kann viele Embeddings und Pinecone-Upserts erzeugen. Ingresslimits und echte Erreichbarkeit UNVERIFIED.
3. **MITTEL–HOCH – ein Chatturn kann mehrere zusätzliche Modellaufrufe erzeugen.** `backend/app/main.py:2310-2348, 2490-2518, 2520-2588, 2600-2635` zeigt Hintergrundzusammenfassung, Query-/Sprachklassifikation, Antwort, optionalen Fact-Scanner/Summary und TTS. Pro-Nutzer-Rate-/Concurrency-Limits wurden im geprüften Pfad nicht gefunden; Feature-Flags und reale Parallelität UNVERIFIED.
4. **MITTEL – CF-RAG-Webrequests haben keinen expliziten Abort/Timeout.** `functions/src/rag_service.ts:94-101, 227-265` ruft bei wenig Kontext Wikipedia und Google CSE parallel auf; kein lokales AbortSignal/Timeout gefunden. Plattformgrenzen nicht ausgeführt.
5. **MITTEL – Memory-Insert kaschiert Embedding-Fehler mit synthetischen Vektoren.** `backend/app/main.py:1404-1415` baut bei Fehler deterministische Füllvektoren und fährt mit Upsert fort (`:1490+`). Das kann Retrieval-Qualität schwächen; reale Wirkung nicht gemessen.
6. **MITTEL – CF-Fehler-Fallback kann denselben Nutzerturn erneut verarbeiten.** `lib/screens/avatar_chat_screen.dart:3483-3550` sendet bei Nicht-2xx/Exception den Turn an FastAPI, auch wenn CF bereits KI-/Vektorarbeit oder Side Effects begonnen hat. Das ist getrennt vom möglichen doppelten Speichern bei erfolgreicher CF-Antwort (Integrations-Befund Nr. 1). Ein zweites Modell-/Vektor-/TTS-Paket ist vom Fehlerzeitpunkt und Live-Routing abhängig und UNVERIFIED.

## Verifikation

Es wurden Quellen, Aufrufer, Konfigurationen und lokale Regeldateien statisch gelesen und querverfolgt. Die folgenden Ausführungen fanden **nicht** statt:

| Prüffeld | Ergebnis | Grenze |
|---|---|---|
| Vorhandene Flutter-Tests | Ein Test (`test/widget_test.dart`) pumpt `HauauApp` und prüft den Titel. Nicht ausgeführt. | Der Test umgeht `bootstrapHauauApp`; `LanguageService` greift beim Aufbau auf `FirebaseAuth.instance` zu. Ein fehlendes Firebase-Testsetup ist möglich, aber nicht als Laufzeitfehler bestätigt. |
| Flutter Analyzer | Nicht ausgeführt. | Keine Analyse- oder Buildbestätigung. |
| Functions-/TypeScript-Builds | Nicht ausgeführt. | Konfigurierte Builds schreiben Artefakte; deshalb nicht gestartet. |
| Rules-/Integrations-/E2E-Tests | Nicht ausgeführt. | Kein Emulator- oder produktiver Firebase-Zustand geprüft. |
| Browser-/Geräteprüfung | Nicht ausgeführt. | UI, Web-Audio und Stripe-Erfolgsrückkanal bleiben zur Laufzeit `UNVERIFIED`. |
| Provider-/Kosten-/Netzwerktests | Nicht ausgeführt. | Keine externen API-Aufrufe, Provider-Quoten oder tatsächlichen KI-Kosten geprüft. |
| Deploy-/Produktionsprüfung | Nicht ausgeführt. | Weder aktive Projekte/Deploys noch tatsächliche Daten, Backups oder veröffentlichte Regeln geprüft. |

Keine Secret-Werte wurden gelesen oder ausgegeben. Keine Tests, Analyzer, Builds, Server, Container oder Deploys gestartet. Während des Wächterlaufs wurden keine Produktcode-, Nutzdaten- oder Produktionsänderungen vorgenommen; aktualisiert wurde ausschließlich diese Hauau-Prüfdatei.

## Meta-Prüfung

**Abgenommen nach Korrekturen.** Der Meta-Wächter prüfte alle elf Fachbereiche, die Abdeckungsmatrix, Prioritäten, doppelte Befunde, Secrets-/`.env`-Aussagen, Chat-Persistenz versus KI-Fallback und die `UNVERIFIED`-Grenzen. Admin-Selbsterhöhung ist konsistent als P1 bei deployed Regeln geführt. Die Coverage-Matrix weist geprüfte und ausgeschlossene Pfade sowie nicht visuell oder zur Laufzeit geprüfte Bereiche aus. Es blieben keine Dokumentationsblocker für den Abschluss von v001.
