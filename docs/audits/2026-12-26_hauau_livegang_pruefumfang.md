# hauau · Prüfnachweis zum Livegang am 26. Dezember 2026

[Zur Entscheidung und den Fundstellen](2026-12-26_hauau_livegang_waechter.md)

## Erneute Gesamtprüfung nach 27 bis 33

**1.186 Textdateien mit 357.468 Zeilen erfasst.** Der direkte Vergleich zum letzten Stand umfasst 1.168 Dateien und 356.652 Zeilen. Dazu kommen 18 separat ausgewiesene Dateien mit 816 Zeilen. Die vollständige Zählung und die sprachspezifischen Prüfungen sind von der fachlichen Prüfung einzelner Abläufe zu unterscheiden. Es gibt keinen Nachweis einer manuellen Einzelabnahme jeder Zeile.

**Prüfstand** · Die Prüfsumme über die nach Pfad sortierten Dateihashes des bisherigen Umfangs ist `32da63ad92914d5d7d4dba1baf5cc354428a48be245462c49dd4e7d42ecd2269`. Gegenüber dem Stand `2daf57bd…` änderten sich 35 Dateien, davon 27 mit geänderter Zeilenzahl. Alle 1.168 Pfade sind erneut erfasst. Die zwei Berichte liegen außerhalb der Prüfsummen. Eine veröffentlichte Version wird damit nicht identifiziert.

### Reichweite am aktuellen Stand

| Verfahren im Dateiverzeichnis | Dateien | Zeilen |
|---|---:|---:|
| Dart-Analyzer | 365 | 154.484 |
| JS-Syntax | 330 | 95.910 |
| JSON | 62 | 41.350 |
| TypeScript | 158 | 27.815 |
| Python-AST | 81 | 16.726 |
| Textkontrolle | 76 | 8.359 |
| HTML-Parser | 24 | 5.118 |
| Apple-Format | 11 | 1.851 |
| CSS-Parser | 9 | 1.510 |
| Shell-Syntax | 23 | 1.124 |
| Regelprüfung | 2 | 978 |
| XML | 16 | 766 |
| TS-Syntax (Kopie) | 1 | 231 |
| Ruby-Syntax | 2 | 197 |
| Swift-Parser | 6 | 127 |
| JSON mit Kommentaren | 1 | 77 |
| JS-Vorlage | 1 | 29 |
| **Vergleichsmenge** | **1.168** | **356.652** |
| Zusätzliche Texte und Konfigurationen | 18 | 816 |
| **Insgesamt** | **1.186** | **357.468** |

- [Dateien und Zeilen](#dateien-und-zeilen) führt im Feld „Aktuell“ die Zeilenzahl dieser Prüfung und im Feld „Früher“ die Ausgangszahl vor beiden Korrekturrunden. Enthalten sind Tests, Kommentare, Leerzeilen, Sprachdateien und 158 erzeugte JS-Dateien mit 35.355 Zeilen. Die zusätzlichen 18 Pfade stehen separat unten.
- `dart analyze --format machine lib test tools` ergab 0 Fehler, 42 Warnungen und 183 Hinweise. Alle 42 Warnungen stimmen nach Datei, Zeile und Kennung mit dem [Verzeichnis](#warnungen-des-dart-analyzers) überein. Alle drei TypeScript-Projekte liefen mit `--noEmit` fehlerfrei. `--listFilesOnly` enthielt alle 158 TypeScript-Quellen, davon 150 in `functions/src` mit 27.083 Zeilen. Die Sicherung mit Endung `.ts.bak` wurde separat von esbuild als TypeScript gelesen. Node hatte den Eingabestrom zuvor als CommonJS behandelt und den ersten Import abgewiesen.
- `node --check` prüfte 330 Dateien und separat die von Flutter-Platzhaltern bereinigte Vorlage im Eingabestrom. 27 einfache eingebettete Skripte wurden als getrennte Blöcke geprüft. Fünf Importmaps oder JSON-Blöcke bestanden die Strukturprüfung. esbuild las die neun CSS-Dateien. Der ältere HTML-Parser von `xmllint` meldete bei 12 von 24 HTML-Dateien Auffälligkeiten, darunter moderne HTML- und SVG-Elemente. Keine vollständige HTML5-Validierung.
- 81 Python-Dateien liefen einzeln durch `python3 -IB -m ast`. Hinzu kamen Shell-, Swift- und Ruby-Syntaxprüfung sowie JSON-, XML- und Apple-Strukturprüfung wie im Verfahrensabschnitt beschrieben. Die Realtime-Database-Regeln wurden nach Entfernen der Kommentarzeilen als JSON geprüft. Firestore mit 55 und Storage mit 11 `match`-Blöcken wurden textuell und anhand ausgewählter Rechteflüsse geprüft. Es gab keinen Firebase-Regelstart. Die 76 Dateien mit „Textkontrolle“ haben keinen eigenen Sprachparsernachweis.
- Die Prüfung des Textbestands fand keine Zeilen mit den gesuchten Merge-Konfliktmarkern. Offene Implementierungsvermerke betreffen unter anderem `backend/bithuman_livekit_agent.py:80` und `backend/liveportrait_stream_server.py:26,85,100`. Ihre aktive Nutzung ist offen. Die drei Erstattungszustände sind in allen 37 Sprachdateien einschließlich der Vorlage vorhanden.
- Bildmaße für 59 Dateien, H.264 und AAC in den drei geprüften MP4-Dateien und zwei Schriftdateien der Familie Plus Jakarta Sans wurden erneut erkannt. Die drei iOS-Startbilder messen jeweils 1 × 1 Pixel. `ios/Runner/Base.lproj/LaunchScreen.storyboard:19–22,35` verwendet das Bild zentriert auf Weiß. Die Darstellung auf einem Gerät ist ungeprüft.

### Aufrufe und Abhängigkeiten

- Das [Namensverzeichnis](#namensabgleich-der-functions) wurde erneut mit dem aktuellen Export- und Aufrufbestand abgeglichen. Die 178 Einträge stimmen überein. 175 Exportnamen einschließlich Gruppen und Hilfsfunktionen, 58 wörtliche Namen in Dart und 18 im Web. Von 64 verschiedenen wörtlichen Aufrufen fanden sich 61 in der Exportmenge. Drei historische Rechnungsnamen in `lib/screens/transactions_screen.dart:815–858` sind weiterhin nicht zugeordnet. Ihre Erreichbarkeit ist getrennt von der aktiven Rechnungserstellung zu beurteilen.
- [721 Deklarationszeilen](#deklarationen-in-functionssrc) statt zuvor 716. Die zusätzlichen Exporte heißen `verifyFunding`, `reconcileBuyerCart`, `retireChatSponsors`, `checkActiveSponsors` und `withCartCheck`. Das Verzeichnis umfasst die benannten Deklarationsformen, keine vollständige Liste dynamischer Handler.
- Der breitere Abgleich erfasste 1.379 lokale Dart-Pfadangaben und 817 relative Modulverweise aus Web- und Backendquellen. Vier nicht aufgelöste Ziele stehen in Kommentaren in `welcome_screen.dart:11` und `functions/src/index.ts:89–91`. Der Pfadabgleich erreichte aus den drei Dart-Starts 270 von 300 Dateien unter `lib` und aus dem Firebase-Einstieg 149 von 150 TypeScript-Quellen der Haupt-Functions. Die verbleibenden Pfade entsprechen der weiter unten aufgeführten Liste.
- Ergänzend wurden 398 Verweise auf JS, CSS und HTML in Web, Dart und Auslieferungsskripten erfasst. Über wörtliche Verweise ab Web-HTML und Dart fanden sich 74 von 76 Web-JS- und CSS-Dateien. `scripts/build_web_release.sh:35` kopiert zusätzlich `retire-flutter-worker.js`. Für `web/campaign-purchase.js` fehlt bei dieser Methode der Einstieg. Im Python-Bestand wurden 66 Dekoratorzeilen für HTTP- oder WebSocket-Routen ermittelt. Textverweise belegen keine Laufzeitnutzung.

### Lokale Gegenproben

**61 von 61 isolierten Prüfungen bestanden.** Unter Node liefen `functions/test/live_release_checks.test.cjs` und `functions/test/campaign_downloads.test.cjs` mit zusammen 34 Fällen. Python-Unittest führte sechs Fälle in `test/memory_query_health_test.py` und 21 in `test/chat_turn_protocol_test.py` aus. Die Prüfungen verwenden simulierte Abhängigkeiten. Die früheren Emulatorergebnisse werden hier nicht mitgezählt. Es gab keinen App-Start, Browsertest, nativen Build, produktiven API-Aufruf oder Deploy.

### Zusätzliche 18 Dateien

Prüfsumme `bcb1283db54abd395995621d788822c8b7f9d601dbd9b5d4a97bad354d283aeb`. Textumfang und Konfliktmarker geprüft. Die vier JSON-Dateien sowie die Apple-Einstellung wurden zusätzlich strukturell gelesen. Für die Kaufbedingungen wurde der Bezug zu `purchaseConfirmation.ts:30–36` und zur Werbe- und Provisionslogik geprüft. Die ausgeschlossenen Datenarten sind dieselben wie im historischen Verfahrensabschnitt.

~~~text
Zeilen  Pfad
    57  .gitignore
    14  android/.gitignore
    93  assets/fonts/OFL.txt
    61  assets/personas/fitness_coaching.txt
    44  assets/personas/psych_base.txt
    59  assets/personas/sex_flirt_erotik.txt
    75  assets/scraped/data/sunriza_content.json
    34  backend/.gcloudignore
    16  functions/.gcloudignore
    83  functions/purchase-terms.txt
    34  ios/.gitignore
     8  ios/Runner.xcodeproj/project.xcworkspace/xcshareddata/WorkspaceSettings.xcsettings
   122  ios/Runner/Assets.xcassets/AppIcon.appiconset/Contents.json
    23  ios/Runner/Assets.xcassets/LaunchImage.imageset/Contents.json
     1  linux/.gitignore
     7  macos/.gitignore
    68  macos/Runner/Assets.xcassets/AppIcon.appiconset/Contents.json
    17  windows/.gitignore
~~~

## Frühere Gesamtprüfung vor 27 bis 33

Der damalige Stand umfasste **1.168 Dateien und 355.960 Textzeilen**. Das Dateiverzeichnis wurde für die neueste Prüfung fortgeschrieben. Die Zahl erfasst Zeile 1 bis zum jeweiligen Dateiende einschließlich Kommentaren und Leerzeilen. Tests, Übersetzungen, Drittcode innerhalb des Webverzeichnisses und Kompilate sind in der Gesamtsumme enthalten. Die Menge an ausgeführtem oder manuell fachlich gelesenem Code lässt sich daraus nicht ableiten.

SHA-256 der sortierten Dateiprüfsummen des neuen Stands gemäß der unten dokumentierten Auswahl

~~~text
2daf57bd78de175901726864702a42e3cf715efdf511a8c8807de8197e386d03
~~~

### Aktuelle Verfahren

| Verfahren | Dateien | Zeilen |
|---|---:|---:|
| Dart-Analyzer | 365 | 154.442 |
| JS-Syntax | 330 | 95.452 |
| JSON | 62 | 41.350 |
| TypeScript | 158 | 27.623 |
| Python-AST | 81 | 16.726 |
| Textkontrolle | 76 | 8.359 |
| HTML-Parser | 24 | 5.118 |
| Apple-Format | 11 | 1.851 |
| CSS-Parser | 9 | 1.510 |
| Shell-Syntax | 23 | 1.124 |
| Regelprüfung | 2 | 978 |
| XML | 16 | 766 |
| TS-Syntax (Kopie) | 1 | 231 |
| Ruby-Syntax | 2 | 197 |
| Swift-Parser | 6 | 127 |
| JSON mit Kommentaren | 1 | 77 |
| JS-Vorlage | 1 | 29 |
| **Gesamtsumme** | **1.168** | **355.960** |

- Der Analyzer für `lib`, `test` und `tools` meldete **0 Fehler, 42 Warnungen und 183 Hinweise**. Unter den Warnungen sind 28 ungenutzte Elemente, fünf ungenutzte Felder, eine ungenutzte lokale Variable, vier experimentelle Nutzungen und je ein Hinweis zu geschütztem Zugriff, totem Code, überflüssiger Nullprüfung sowie unerreichbarem Null-Ersatz. Die Fundstellen stehen am Ende. Die drei TypeScript-Projekte liefen mit `--noEmit` ohne Diagnosefehler. Der Abgleich mit `--listFilesOnly` enthält alle 150 Dateien mit Endung `.ts` unter `functions/src`. Unter ihnen liegen 26.891 Zeilen. Die Sicherung mit Endung `.ts.bak` erhielt separat eine Syntaxprüfung.
- Für JavaScript, Python, Shell, Swift, Ruby, XML, JSON und Apple-Dateien wurden die unten beschriebenen lokalen Verfahren erneut angewendet. Das Windows-Manifest lief zusätzlich über den XML-Parser. Die JavaScript-Prüfung umfasst 158 generierte Dateien mit 35.115 Zeilen. Ein syntaktisch lesbares Kompilat kann inhaltlich veraltet sein. Das ist beim Orchestrator relevant.
- Alle 24 HTML-Dateien liefen durch den HTML-Parser der lokalen Python-Standardbibliothek. Die zusätzliche Prüfung mit `xmllint --html` meldete bei 12 Dateien Auffälligkeiten, darunter HTML5- und SVG-Tags. Der ältere Parser erlaubt kein Urteil über die HTML5-Konformität. Die 27 einfachen Inline-Skripte liefen zusammen, jeweils in einem eigenen Block, durch `node --check`. Fünf weitere JSON- und Importmap-Blöcke waren lesbar. Die neun CSS-Dateien liefen ohne Parsermeldung durch esbuild. Layout, Ausführungsreihenfolge und Browserreaktion sind damit nicht abgenommen.
- Alle 37 Sprachdateien einschließlich der Vorlage enthalten die drei Erstattungszustände. Die Größe liegt zwischen 789 und 1.157 Einträgen. Die beiden Regeldateien für Firestore und Storage wurden anhand ausgewählter Rollen und Abläufe im Kontext gelesen. Die Realtime-Database-Datei wurde strukturell nach Ausblenden der Kommentare geprüft. Es gab in dieser Runde keinen Regel- oder App-Start.
- Über die ganze Textmenge wurden die Zeilen erfasst, die Prüfsumme gebildet und die Texte auf Konfliktmarker sowie offene Implementierungsvermerke gesichtet. Es gab keine Treffer für die geprüften Konfliktmarker. Die 76 Dateien mit „Textkontrolle“ haben keinen eigenen belegten Sprachparser. Dazu zählen native Plattformdateien, Build-Konfigurationen, Paketlisten, Dockerdateien und YAML. Die Prüfung deckt ihre Zeilen technisch ab, die manuelle Beurteilung hängt vom untersuchten Ablauf ab. Die Ausschlüsse der Ausgangsprüfung gelten unverändert.
- Es wurden keine Apps, Dienste oder echten Zahlungen gestartet. Die früheren Laufzeitergebnisse sind in den historischen Abschnitten separat ausgewiesen. Die technische Kontrolle verbürgt keine fachliche Fehlerfreiheit jeder Zeile.

### Abhängigkeiten und Einstiegspunkte

Die Auswertung erfasste **2.183 lokale Verweise** aus den betrachteten Dart-Importen, Exporten, Teilen und bedingten Importen sowie relativen `from`-, `import()`- und `require()`-Verweisen in Web, Functions und Orchestrator. Mehrere Verweise auf dasselbe Modul zählen einzeln. Drei nicht vorhandene Social-Module treten nur in auskommentierten Exporten in `functions/src/index.ts:89–91` auf. Die Auswertung löst keine beliebig zusammengesetzten Pfade auf.

Von `lib/main.dart`, `lib/main_dev.dart` und `lib/main_prod.dart` aus erreicht diese statische Verfolgung 270 von 300 Dart-Dateien unter `lib`. Ausgehend von `functions/src/runtime.ts` erreicht sie 149 von 150 TypeScript-Dateien unter `functions/src`. Die übrigen Dateien waren Teil der Sprachprüfungen. Ein fehlender direkter Pfad ist kein Nachweis entbehrlichen Codes. Ein Import belegt auch keine tatsächliche Nutzung zur Laufzeit.

<details>
<summary>Dateien außerhalb der so ermittelten Startpfade</summary>

~~~text
functions/src/mediaCheckout_old.ts
lib/boot/engineering_notes.dart
lib/firebase_options.dart
lib/models/legal_page.dart
lib/screens/avatar_editor_screen.dart
lib/screens/credits_usage_screen.dart
lib/screens/debug_auth_screen.dart
lib/screens/legal_page_screen.dart
lib/screens/main_navigation_screen.dart
lib/screens/sonic_video_page.dart
lib/screens/sunriza_content_screen.dart
lib/screens/welcome_screen.dart
lib/services/audio_player_service.dart
lib/services/dynamics_service_modal.dart
lib/services/firebase_diagnostics.dart
lib/services/legal_service.dart
lib/services/media_upload_service.dart
lib/widgets/avatar_nav_bar.dart
lib/widgets/avatar_overlay.dart
lib/widgets/legal/legal_static_page.dart
lib/widgets/media/instagram_reel_embed.dart
lib/widgets/media/timeline_audio_slider.dart
lib/widgets/media_upload_widget.dart
lib/widgets/payment_method_selector.dart
lib/widgets/primary_button.dart
lib/widgets/safe_network_image.dart
lib/widgets/status_widget.dart
lib/widgets/sticky_avatar_nav.dart
lib/widgets/text_input_widget.dart
lib/widgets/viseme_mixer.dart
lib/widgets/youtube_player_web.dart
~~~

</details>

## Ursprüngliche Prüfung vor den sieben Korrekturen

Die folgenden früheren Summen, Umgebungen und Laufzeitergebnisse dokumentieren die erste Prüfung. Für den aktuellen Quellstand gelten die Summen oben und die Verzeichnisse nach dem historischen Abschnitt.

Dieser Anhang nennt das konkrete Verfahren je Datei. Die Zuordnung gilt für den gesamten Textbereich von Zeile 1 bis zum angegebenen Dateiende. Ein Sprachwerkzeug verarbeitet auch Quellcode, der in keinem Test ausgeführt wird. Kommentare und Leerzeilen zählen mit. Es gab weder eine instrumentierte Messung der Laufzeitabdeckung noch eine manuelle Freigabe sämtlicher Zeilen. Der Ergebnisstatus der Prüfungen gilt nur für die nachfolgend abgegrenzten Verfahren.

## Prüfmenge

| Verfahren | Dateien | Textzeilen |
|---|---:|---:|
| Dart-Analyzer | 365 | 154.544 |
| JS-Syntax | 330 | 94.676 |
| JSON | 62 | 41.251 |
| TypeScript | 158 | 27.250 |
| Python-AST | 81 | 16.726 |
| Erfasst | 78 | 8.604 |
| HTML-Teilprüfung | 24 | 5.118 |
| Apple-Format | 11 | 1.851 |
| CSS-Bestand | 9 | 1.510 |
| Shell-Syntax | 23 | 1.124 |
| Regeltext | 2 | 978 |
| XML | 15 | 752 |
| Ruby-Syntax | 2 | 197 |
| Swift-Parser | 6 | 127 |
| JSON mit Kommentaren | 1 | 77 |
| JS-Vorlage | 1 | 29 |
| **Gesamt** | **1.168** | **354.814** |

- **Dart** umfasst 300 Dateien in `lib`, 63 in `test` und zwei in `tools`. `dart analyze --format=machine lib test tools` endete mit Status 2. Die 42 Warnungen entfallen auf 28 ungenutzte Elemente, fünf ungenutzte Felder, eine ungenutzte lokale Variable, vier experimentelle Verwendungen sowie je eine Warnung zu totem Code, unnötiger Nullprüfung, unerreichbarem Null-Ersatz und geschütztem Zugriff. Dazu kommen 183 Hinweise. Keine Analyzerfehler.
- **TypeScript** umfasst die drei Projekte `functions`, `functions_memory` und `orchestrator`. Jeweils lokales `node_modules/.bin/tsc --noEmit --pretty false --diagnostics -p <Projekt>/tsconfig.json`. Alle drei ohne Diagnosefehler. Für `functions` zusätzlich mit `--listFilesOnly` abgeglichen. Alle 150 TS-Dateien in `functions/src` mit 26.518 Zeilen sind enthalten. Die 7 Orchestrator-Quellen und die eine Memory-Quelle ergänzen die 158 TS-Dateien. Die deaktivierte Prüfung von Bibliotheksdeklarationen blieb gemäß Konfiguration bestehen. Die 231 Zeilen der Sicherung `mediaCheckout.ts.bak` gehören nicht zum Compilerlauf. `mediaCheckout_old.ts` exportiert Funktionen aus `mediaCheckout.ts` weiter.
- **JavaScript** umfasst 230 JS-, 100 CJS- und eine MJS-Datei. Einzelprüfung mit `node --check` für 330 Dateien. Bei `web/flutter_bootstrap.js` wurden ausschließlich im Eingabestrom die zwei SDK-Einfügungen weggelassen und der Versionsplatzhalter durch `null` ersetzt. Die resultierende Vorlage war syntaktisch lesbar. Die 331 Dateien enthalten 158 JS-Ausgaben aus `functions/lib`, `functions_memory/lib` und `orchestrator/dist`. Der erfolgreiche Parserlauf belegt keine Aktualität der erzeugten Dateien.
- **Python** wurde mit `python3 -IB -m ast` je Datei unter Python 3.14.0 geparst. Keine Ausführung der Dienste oder Prüfung ihrer Abhängigkeiten. **Shell** mit `bash -n` für 22 SH-Dateien und den Android-Wrapper. **Swift** mit `swiftc -frontend -parse` je Datei, **Ruby** mit `ruby -c` je Podfile. Alle genannten Sprachprüfungen außer dem ausgewiesenen Dart-Status ohne Syntaxfehler.
- **Strukturformate.** `jq empty` für JSON einschließlich der Konfigurations- und Sprachdateien, bei `database.rules.json` nach Weglassen der Kommentarzeilen im Eingabestrom. `xmllint --noout --nonet` für XML und `plutil -lint` für Apple-Projektformate. Die Werte der 37 JSON-Kataloge einschließlich Sprachvorlage sind Zeichenketten. Unterschiedliche Schlüsselmengen wurden festgestellt. Die Zahl der Einträge liegt zwischen 786 und 1.157.
- **Web.** `xmllint --html` lieferte Parsermeldungen. HTML5-Konformität ist damit ungeprüft. 27 einfache eingebettete Skripte wurden getrennt durch Blockklammern zusammen an `node --check` gegeben. Fünf weitere Blöcke mit JSON oder Importmaps bestanden die JSON-Prüfung. Das Verfahren prüft weder die reale Ladereihenfolge noch Interaktionen zwischen Skripten. CSS wurde erfasst und in ausgewählten Layoutpfaden gelesen. Keine vollständige CSS-Validierung.
- **Regeltext** bezeichnet eine Quellprüfung ausgewählter Rollen und Datenpfade in Firestore und Storage. Keine Kompilierung durch Firebase oder Ausführung im Emulator. **Erfasst** bezeichnet Dateien ohne belegten eigenen Parserlauf, einschließlich Plattformstarts, Dockerdateien, Konfigurationen, Sicherungen und Paketlisten. Beispiele daraus wurden für die Modul- und Betriebsprüfung gelesen. Das ist keine Einzelfreigabe.
- **Grafik und Medien außerhalb der Textsumme.** `magick identify -ping` konnte 59 Bilddateien in den ausgewählten App-, Web- und Plattform-Assetordnern mit positiven Bildmaßen identifizieren. Mehrere Icon-Größen zählen als eine Datei. `ffprobe` erkannte in drei MP4-Dateien unter `assets/universalVideo` jeweils H.264 und AAC. `fc-scan` erkannte die beiden Schriftdateien für Plus Jakarta Sans. Weder vollständige Dekodierung noch sichtbare Darstellung, Barrierefreiheit oder die Auslieferung aller Dateien sind dadurch verifiziert.
- **Ausgeschlossen** sind insbesondere gesperrte Umgebungsdateien und Zugangsdaten, operative Personen- oder Nutzdaten, Kontodateien, Protokolle, Schlüssel- und Signaturdateien, die Inhalte nicht erforderlicher Datenexporte, Binärinhalte, installierte Abhängigkeiten, virtuelle Umgebungen, SDKs, Build- und Cacheverzeichnisse, lokale Historie, Quellkarten, Symlink-Ziele, Dokumentationsbestände und die hier erstellten Berichte. Projektanweisungen und ausgewählte frühere Audits wurden separat gelesen. Die Liste enthält daher bewusst keine Aussage über jede physisch vorhandene Datei. Der Prüfumfang ist auf das hauau-Repository begrenzt.

## Testläufe

Die Selektoren stehen hier zur Identifikation der vorhandenen Tests. Die Zahlen beziehen sich jeweils auf den letzten aussagekräftigen Lauf pro Gruppe. Die acht Triggerfehler wurden danach eng reproduziert und nicht doppelt gezählt.

| Gruppe | Bestanden | Fehler | Übersprungen | Abgrenzung |
|---|---:|---:|---:|---|
| Flutter | 512 | 0 | 2 | `flutter test --no-pub --reporter expanded --concurrency=3`, Standard-VM |
| Node A | 630 | 8 | 0 | 10 Web-Suiten und 3 weitere Dateien. Der Chrome-Migrationsfall war per Namensfilter ausgenommen und ist nicht Teil dieser Summe. |
| Node B | 46 | 3 | 17 | 10 Functions-Testdateien. Fehlender Bucket beim ersten Start durch fiktive Konfiguration für den Testprozess abgegrenzt. |
| Node C | 32 | 0 | 2 | 8 Dateien zu Kampagnen, Abruf, Guthaben und Vorschauen. |
| Node D | 1 | 0 | 0 | Sprachausgabe mit temporärem Loopback-Testserver und synthetischer Bestätigung. |
| Python | 9 | 0 | 0 | `python3 -B -m unittest discover -s scripts -p 'test_release_stripe.py'` und `python3 -B orchestrator/test_speech_isolation.py`. |

**Node-Auswahl.** Insgesamt 22 der 79 Dateien mit Endung `.test.cjs` unter `functions/test` waren in den Läufen enthalten, dazu zehn Dateien aus `test`. Echte Browserabläufe, Emulatorläufe, vorhandene Kundendaten und externe Integrationen sind kein Bestandteil der ausgewiesenen lokalen Erfolge. Gruppen B bis D liefen mit bereinigter Prozessumgebung und einem ausschließlich für den Prozess angegebenen fiktiven Projekt und Bucket. Keine echten Providerparameter.

~~~text
A  node --test --test-skip-pattern='Chrome migrates v2' --test-reporter=spec
   test/{guest_discovery_refresh,guest_share_return,hero_media_range,hero_sound,home_comment_reload,home_video_window,owner_hero_reload,private_gallery_cache,private_gallery_owner_authorization,private_gallery_safari_transfer}.cjs
   functions/test/{campaign_shop_locales,owner_avatar_connection,live_release_checks}.test.cjs
B  functions/test/{audit_runtime,campaign_test_checkout,profile_access,storage_legal,chat_ads,media_card_authentication,media_maintenance,chat_turn,media_purchase,media_invoice_library}.test.cjs
C  functions/test/{campaign_invoices,campaign_downloads,campaign_checkout_session,memory_retrieval,meta_campaign_provision,tiktok_campaign_provision,service_credit_refund,media_offer_preview}.test.cjs
D  functions/test/chat_speech_confirmation.test.cjs
~~~

## Nachvollziehbarkeit des Textstands

Die Prüfsumme über die nach Pfad sortierte Ausgabe der SHA-256-Dateiprüfsummen wurde bei der Berichtserstellung ermittelt und zum Abschluss erneut verglichen. Sie beschreibt die Dateiliste dieses Anhangs. Sie bestätigt keinen Commit, kein bereits laufendes Build und keine Liveversion.

~~~text
5562883a61e7c451ecf0f0ab6c87f7402743e81ec0642a3d46b4293f3ab893a3
~~~

Auswahl für die Zeilenzählung im Projektstamm mit ripgrep. Der Ausdruck `^` zählt auch Leerzeilen. Das Ergebnis wurde für die Darstellung nach Verfahren beschriftet. Für die Standprüfung wurde mit denselben Pfadfiltern die Variante `--files -0` anstelle des Zählmusters verwendet und die Ausgabe über `xargs -0 shasum -a 256 | shasum -a 256` zusammengefasst.

~~~text
rg --sort path --count --include-zero '^' --hidden --no-ignore -g '!.env' -g '!.env.*' -g '!*.env' -g '!.git' -g '!.firebase' -g '!.history' -g '!.dart_tool' -g '!.venv*' -g '!venv' -g '!env' -g '!node_modules' -g '!build' -g '!Pods' -g '!.symlinks' -g '!.plugin_symlinks' -g '!ephemeral' -g '!.gradle' -g '!__pycache__' -g '!tts_apiKeys' -g '!*.pem' -g '!*.key' -g '!*.p8' -g '!*.p12' -g '!*.jks' -g '!**/site-packages/**' -g '*.{dart,ts,sh,cjs,js,mjs,py,swift,cc,h,cpp,m,kt,kts,java,cmake,css,html,rules,xml,xcconfig,storyboard,xib,xcscheme,xcworkspacedata,entitlements,pbxproj,yml,yaml,plist,dockerfile,dockerignore,htaccess,bat,rc,manifest}' -g '!GoogleService-Info*.plist' -g '*Dockerfile' -g 'Podfile' -g 'Makefile' -g 'Procfile' -g 'gradlew' -g 'CMakeLists.txt' -g 'requirements*.txt' -g 'firestore.indexes.json' -g 'database.rules.json' -g 'firebase*.json' -g 'cors.json' -g 'manifest.json' -g '.firebaserc' -g 'tsconfig.json' -g 'package*.json' -g 'assets/lang/*.json' -g 'web/campaign-i18n/*.json' -g 'functions/{lib,src}/*.json' -g 'test/media_money_cases.json' -g 'pubspec.lock' -g 'Podfile.lock' -g 'gradle.properties' -g 'gradle-wrapper.properties' -g 'mediaCheckout.ts.bak' -g '!.env.*' -g '!.env' -g '!*.env'
~~~

## Namensabgleich der Functions

Im aktuellen Stand wurden 175 verschiedene Namen über `exports.NAME` im generierten `functions/lib/index.js` und die Deklarationen der 14 direkt mit Stern eingebundenen Quellmodule gefunden. Enthalten sind auch Hilfsfunktionen und Gruppen wie `campaignWithdrawal`, die mehrere Trigger zusammenfassen. Die Zahl bezeichnet keine Deploymentzählung. Von 58 wörtlichen Aufrufnamen in Dart und 18 im Web verbleiben nach Zusammenführung 64 verschiedene Namen. 61 finden sich in der Exportmenge. Drei nicht zugeordnete alte Rechnungsnamen sind im Bericht eingeordnet. Betrachtet wurden `httpsCallable`, `_guestMediaRead` und `invoke`. Die beiden Aktionsnamen aus `_invoke` in `ghost_avatar_share.dart` sind keine Endpunkte. Dynamische Namen und HTTP-Routen sind nicht vollständig auf diesem Weg erfasst.

~~~text
Export   Dart     Web      Name
ja       –        –        advanceWeeklyMediaMaintenance
ja       ja       –        annotateAvatarImage
ja       –        –        artistIndex
ja       –        –        authorizeLiveSpeech
ja       ja       ja       avatarAccess
ja       –        –        avatarChat
ja       ja       –        avatarCommunity
ja       –        –        avatarMemoryInsert
ja       ja       ja       avatarPreparedContent
ja       –        –        backfillAudioThumbsAllAvatars
ja       –        –        backfillAudioWaveforms
ja       –        –        backfillOriginalFileNames
ja       –        –        backfillThumbsAllAvatars
ja       –        –        backfillVideoDocuments
ja       –        –        backfillVideoPreviews
ja       –        –        buyMediaWithCredits
ja       ja       ja       campaignMediaCheckout
ja       ja       ja       campaignMediaDownload
ja       –        –        campaignWithdrawal
ja       ja       –        cancelMediaCheckout
ja       ja       –        chatAdPlacement
ja       –        –        checkCreditPackages
ja       ja       –        circleAction
ja       –        –        cleanAllAvatarsNow
ja       –        –        cleanStorageAndFixDocThumbs
ja       –        –        cleanupPrivateVoiceSample
ja       –        –        closeTimelineAds
ja       –        –        confirmChatSpeech
ja       –        –        confirmedCheckoutDetails
ja       –        –        copyMediaToMoments
ja       ja       –        createCardSetupCheckout
ja       ja       –        createConnectedAccount
ja       ja       –        createCreditsCheckoutSession
ja       ja       ja       createMediaCheckoutSession
ja       ja       –        createPaidLiveAvatar
ja       –        –        createPaymentIntentWithCard
ja       ja       –        createSellerDashboardLink
ja       –        –        createSetupIntent
ja       –        –        createTalkingHeadJob
ja       –        –        creditsShopQuote
ja       ja       –        deleteOwnedAvatar
ja       –        –        deletePaymentMethod
ja       ja       –        disconnectSellerAccount
ja       ja       –        ensureInvoiceFiles
–        ja       –        ensureInvoiceForTransaction
ja       –        –        ensurePurchaseInvoice
ja       –        –        expireCreditsPackage
ja       –        –        expireFanVideos
ja       –        –        extractVideoFrameAtPosition
ja       ja       –        fanVideoAction
ja       –        –        fileChunks
ja       ja       –        finishHeroMp4
ja       –        –        fixVideoAspectRatios
ja       –        –        generateAvatarResponse
ja       ja       –        generateAvatarTraining
ja       –        –        generateInvoice
ja       –        –        generateLiveVideo
ja       –        –        generateMissingVideoThumbs
ja       –        –        generateVideoPreview
ja       ja       –        getAvatarBundleEditor
ja       ja       –        getCreditsCheckoutDetails
–        ja       –        getInvoiceAnchorStatus
ja       ja       ja       getMediaOfferPreview
ja       ja       ja       getMediaTimelineOffers
ja       ja       –        getMomentAvatarLabels
ja       ja       –        getPaidLiveAvatarStatus
ja       ja       –        getPaymentMethods
ja       ja       ja       getPublicAvatars
ja       ja       –        ghostAvatarShare
ja       ja       ja       ghostCashCheckout
ja       ja       –        ghostCreditOverview
ja       –        ja       ghostLabelAction
ja       –        –        ghostRelease
ja       –        –        gravityChatAd
ja       –        –        handleConnectedPayment
ja       –        –        handleMediaPurchaseWebhook
ja       –        –        healthCheck
ja       –        –        imageThumbnail
ja       –        –        importSettings
ja       –        –        indexAvatarFavoriteMembers
ja       –        –        indexOwnerAvatarList
ja       –        –        indexPrivateAvatarNames
ja       –        –        instagramThumb
ja       –        –        linkedinThumb
ja       ja       –        listAvatarFacts
ja       ja       –        listAvatarVoices
ja       –        –        llm
ja       –        ja       manageAccountErasure
ja       –        ja       manageAdConnections
ja       ja       –        manageAvatarMemoryFiles
ja       ja       –        manageCreditSubscription
ja       –        ja       manageLegalDeclarations
ja       ja       –        manageMediaMusicRights
ja       ja       –        manageStorageSubscription
ja       –        –        mediaCheckoutWebhook
ja       ja       –        moderateAvatar
ja       ja       –        normalizeCreditWallet
ja       –        –        notifyCampaignConsentChange
ja       –        –        notifyCampaignInvitationChange
ja       –        –        notifyPublicAvatarChange
ja       –        –        onCreditMediaStageExpired
ja       –        –        onGalleryUploadCancelled
ja       –        –        onHauauAccountDeleted
ja       –        –        onMediaCreateSetAudioThumb
ja       –        –        onMediaCreateSetAvatarImage
ja       –        –        onMediaCreateSetDocumentThumb
ja       –        –        onMediaCreateSetImageThumb
ja       –        –        onMediaCreateSetVideoThumb
ja       –        –        onMediaDeleteCleanup
ja       –        –        onMediaObjectDelete
ja       –        –        onMediaReplacementCleanup
ja       –        –        onMediaRevisionJobWrite
ja       –        –        onProfileVideoSourceChanged
ja       –        –        onTimelineAssetDelete
ja       –        –        ownerObjectDeleted
ja       –        –        ownerObjectFinalized
ja       –        ja       paidPromotion
ja       ja       –        prepareAccountDeletion
ja       –        –        prepareMediaPurchaseConfirmation
ja       ja       –        prepareOwnerAvatarList
ja       –        –        preparedChatContext
ja       –        –        processAccountErasure
ja       –        –        processCreditsPayment
ja       –        –        processDocument
ja       –        –        processPromotionCampaigns
ja       ja       ja       promotionAction
ja       ja       ja       purchaseMediaWithCredits
ja       –        –        queueReplacedVideoObject
ja       –        –        queueVideoPreview
ja       –        –        reconcileAbandonedGalleryUploads
ja       –        –        reconcileMediaSellerTaxRefund
ja       ja       –        recordMomentDownload
ja       ja       –        refreshSellerStatus
ja       –        –        releaseStalledLiveAvatarPayments
ja       –        –        removeChatMessageMemory
ja       ja       –        removePrivateVoiceSample
ja       –        –        requestSellerDisconnect
ja       ja       –        reserveOwnerStorage
ja       –        –        resolveReportedAuthor
ja       –        –        restoreAvatarCovers
ja       –        –        resumeAvatarMediaRevocation
ja       –        –        retireAvatarVoices
ja       –        –        retireProfileImage
ja       –        –        retryCampaignAdBookings
ja       –        –        retryMediaConnectSales
ja       –        –        retryPurchaseConfirmations
ja       –        –        retryWeeklyMediaMaintenance
ja       –        –        scheduledStorageClean
ja       ja       –        sellerWithdrawal
ja       –        –        sendPurchaseConfirmation
ja       ja       –        setAvatarBundle
ja       –        –        setDefaultPaymentMethod
ja       ja       –        setSellerDisclosure
ja       –        –        settleCreditsShopSession
ja       –        –        settleMediaConnectSale
ja       ja       –        spendServiceCredits
ja       –        –        startCampaignAdBooking
ja       –        –        startCreditsPackage
ja       –        –        stripeConnectWebhook
ja       –        –        stripeWebhook
ja       –        –        submitLegalDeclaration
ja       –        ja       suggestCampaignCandidates
ja       –        –        syncAvatarProfileKnowledge
ja       –        –        syncPreparedAnswer
ja       –        –        syncReviewedFact
ja       –        –        talkingHeadCallback
ja       –        –        talkingHeadStatus
ja       –        –        testTTS
ja       –        –        tiktokPrefetch
ja       ja       ja       timelineAdAction
ja       –        –        transcribeAvatarAudio
ja       –        –        trimVideo
ja       –        –        tts
ja       ja       –        updateAvatarFact
–        ja       –        upgradeInvoiceForTransaction
ja       –        –        validateRAGSystem
ja       ja       –        verifyGalleryTrack
ja       –        –        xThumb
~~~

## Dateien und Zeilen

~~~text
Verfahren               Aktuell   Früher  Datei
JSON                         5        5  .firebaserc
Textkontrolle                9        9  Makefile
Textkontrolle               26       26  agent.dockerfile
Python-AST                  81       81  agent.py
Textkontrolle               33       33  analysis_options.yaml
Textkontrolle              114      114  android/app/build.gradle.kts
XML                          7        7  android/app/src/debug/AndroidManifest.xml
XML                         45       45  android/app/src/main/AndroidManifest.xml
Textkontrolle              179      179  android/app/src/main/java/io/flutter/plugins/GeneratedPluginRegistrant.java
Textkontrolle                5        5  android/app/src/main/kotlin/com/example/sunriza26/MainActivity.kt
XML                         12       12  android/app/src/main/res/drawable/launch_background.xml
XML                         12       12  android/app/src/main/res/drawable-v21/launch_background.xml
XML                         18       18  android/app/src/main/res/values/styles.xml
XML                         18       18  android/app/src/main/res/values-night/styles.xml
XML                          7        7  android/app/src/profile/AndroidManifest.xml
Textkontrolle               24       24  android/build.gradle.kts
Textkontrolle                5        5  android/gradle/wrapper/gradle-wrapper.properties
Textkontrolle                3        3  android/gradle.properties
Shell-Syntax               160      160  android/gradlew
Textkontrolle               90       90  android/gradlew.bat
Textkontrolle               26       26  android/settings.gradle.kts
HTML-Parser               2015     2015  assets/community/avatar_panel_v3.html
JSON                       797      794  assets/lang/ar.json
JSON                       797      794  assets/lang/bn.json
JSON                       797      794  assets/lang/cs.json
JSON                       797      794  assets/lang/da.json
JSON                      1159     1159  assets/lang/de.json
JSON                       797      794  assets/lang/el.json
JSON                      1102     1102  assets/lang/en.json
JSON                       797      794  assets/lang/es.json
JSON                       791      788  assets/lang/fa.json
JSON                       797      794  assets/lang/fi.json
JSON                       922      922  assets/lang/fr.json
JSON                       797      794  assets/lang/he.json
JSON                       797      794  assets/lang/hi.json
JSON                       797      794  assets/lang/hu.json
JSON                       797      794  assets/lang/id.json
JSON                       797      794  assets/lang/it.json
JSON                       797      794  assets/lang/ja.json
JSON                       797      794  assets/lang/ko.json
JSON                      1061     1061  assets/lang/lang.template.json
JSON                       797      794  assets/lang/mr.json
JSON                       797      794  assets/lang/ms.json
JSON                       797      794  assets/lang/nl.json
JSON                       797      794  assets/lang/no.json
JSON                       797      794  assets/lang/pa.json
JSON                       797      794  assets/lang/pl.json
JSON                       797      794  assets/lang/pt.json
JSON                       797      794  assets/lang/ro.json
JSON                       797      794  assets/lang/ru.json
JSON                       797      794  assets/lang/sv.json
JSON                       797      794  assets/lang/te.json
JSON                       797      794  assets/lang/th.json
JSON                       797      794  assets/lang/tl.json
JSON                       797      794  assets/lang/tr.json
JSON                       797      794  assets/lang/uk.json
JSON                       797      794  assets/lang/vi.json
JSON                       797      794  assets/lang/zh-Hans.json
JSON                       797      794  assets/lang/zh-Hant.json
HTML-Parser                 19       19  assets/legal/imprint.html
HTML-Parser                 27       27  assets/legal/privacy.html
HTML-Parser                 64       64  assets/legal/terms.html
Textkontrolle               52       52  backend/.dockerignore
Textkontrolle               11       11  backend/Dockerfile
Python-AST                  32       32  backend/app/avatar_profile.py
Python-AST                  17       17  backend/app/avatar_publication.py
Python-AST                 182      182  backend/app/chat_turn.py
Python-AST                  84       84  backend/app/chunking.py
Python-AST                2893     2893  backend/app/main.py
Python-AST                 167      167  backend/app/memory_sources.py
Python-AST                 200      200  backend/app/pinecone_client.py
Python-AST                 118      118  backend/app/training_proxy.py
Python-AST                  58       58  backend/app/voice_room.py
Python-AST                 301      301  backend/avatar_backend.py
Python-AST                 353      353  backend/bithuman_agent_complete.py
Python-AST                 197      197  backend/bithuman_agent_elevenlabs.py
Python-AST                 132      132  backend/bithuman_livekit_agent.py
Python-AST                 735      735  backend/bithuman_service.py
Python-AST                 538      538  backend/bithuman_service_clean.py
Python-AST                  11       11  backend/check_bithuman.py
Python-AST                 234      234  backend/generate_dynamics_endpoint.py
Python-AST                 138      138  backend/liveportrait_stream_server.py
Python-AST                  87       87  backend/main.py
Textkontrolle               43       43  backend/requirements.txt
Textkontrolle               27       27  backend/requirements_agent.txt
Shell-Syntax                26       26  backend/start_avatar_backend.sh
Shell-Syntax                38       38  backend/start_main_backend.sh
Python-AST                  97       97  bithuman_agent_local.py
Textkontrolle               22       22  brain/webHtaccress/.htaccess
Shell-Syntax                42       42  check_all_modal_secrets.sh
JSON                         7        7  cors.json
Python-AST                 133      133  create_figure_paid.py
Python-AST                 119      119  create_imx_model.py
JSON mit Kommentaren        77       77  database.rules.json
Shell-Syntax                45       45  deploy_all_modal.sh
Textkontrolle                3        3  devtools_options.yaml
Textkontrolle               86       86  docker-compose.yml
JSON                        14       14  firebase.fanclub-test.json
JSON                         1        1  firebase.json
JSON                        13       13  firebase.rules-test.json
JSON                       126      126  firestore.indexes.json
Regelprüfung               789      789  firestore.rules
Textkontrolle               55       55  flutter.dockerfile
Textkontrolle               30       30  flutter.dockerfile.dockerignore
JS-Syntax                  474      474  functions/lib/accountErasure.js
JS-Syntax                  132      132  functions/lib/adConnectionVerification.js
JS-Syntax                  173      173  functions/lib/adConnections.js
JS-Syntax                  223      223  functions/lib/adPlatforms.js
JS-Syntax                   20       20  functions/lib/adProvisionTypes.js
JS-Syntax                  137      137  functions/lib/audioWaveform.js
JS-Syntax                  553      553  functions/lib/avatarAccess.js
JS-Syntax                  240      240  functions/lib/avatarBundleEditor.js
JS-Syntax                    6        6  functions/lib/avatarBundleLimits.js
JS-Syntax                  136      136  functions/lib/avatarBundleOffers.js
JS-Syntax                  273      273  functions/lib/avatarChat.js
JS-Syntax                  172      172  functions/lib/avatarCommunity.js
JS-Syntax                  441      441  functions/lib/avatarDeletion.js
JS-Syntax                   82       82  functions/lib/avatarFavoriteMembers.js
JS-Syntax                  103      103  functions/lib/avatarHttpAccess.js
JS-Syntax                  302      302  functions/lib/avatarMediaRevocation.js
JS-Syntax                  522      522  functions/lib/avatarMemoryFiles.js
JS-Syntax                  268      268  functions/lib/avatarModeration.js
JS-Syntax                   33       33  functions/lib/avatarProfileFacts.js
JS-Syntax                   46       46  functions/lib/avatarProfileIndex.js
JS-Syntax                   34       34  functions/lib/avatarPublication.js
JS-Syntax                  895      808  functions/lib/avatarTraining.js
JS-Syntax                  557      403  functions/lib/campaignAdBooking.js
JS-Syntax                  165      165  functions/lib/campaignAdMedia.js
JS-Syntax                  145      145  functions/lib/campaignApplications.js
JS-Syntax                  340      340  functions/lib/campaignArtistIndex.js
JS-Syntax                 1221     1168  functions/lib/campaignCart.js
JS-Syntax                   27       27  functions/lib/campaignCartAmounts.js
JS-Syntax                   56       56  functions/lib/campaignCartMediaTax.js
JS-Syntax                  121      121  functions/lib/campaignCatalog.js
JS-Syntax                  333      212  functions/lib/campaignDelivery.js
JS-Syntax                  228      228  functions/lib/campaignDiscovery.js
JS-Syntax                  211      211  functions/lib/campaignDownloads.js
JS-Syntax                   55       55  functions/lib/campaignInvitationChanges.js
JS-Syntax                  127      127  functions/lib/campaignInvoices.js
JS-Syntax                  416      416  functions/lib/campaignOffers.js
JS-Syntax                  515      367  functions/lib/campaignPayments.js
JS-Syntax                  113      113  functions/lib/campaignPrices.js
JS-Syntax                  239      239  functions/lib/campaignSeats.js
JS-Syntax                   68       68  functions/lib/campaignTestCheckout.js
JS-Syntax                  123      123  functions/lib/campaignTranslation.js
JS-Syntax                   22       22  functions/lib/cardSetup.js
JS-Syntax                   52       52  functions/lib/centWallet.js
JS-Syntax                   77       77  functions/lib/chatAdProvider.js
JS-Syntax                  169      169  functions/lib/chatAds.js
JS-Syntax                    6        6  functions/lib/chatCapabilities.js
JS-Syntax                  136      136  functions/lib/chatTurn.js
JS-Syntax                  500      500  functions/lib/circles.js
JS-Syntax                   84       84  functions/lib/commentNames.js
JS-Syntax                   43       43  functions/lib/config.js
JS-Syntax                  112      112  functions/lib/creatorAdvertising.js
JS-Syntax                  270      270  functions/lib/creatorLandingPages.js
JS-Syntax                  120      120  functions/lib/creditGifts.js
JS-Syntax                  178      178  functions/lib/creditPayout.js
JS-Syntax                  245      245  functions/lib/creditSubscriptions.js
JS-Syntax                   51       51  functions/lib/directChargeAccount.js
JS-Syntax                  192      192  functions/lib/factReview.js
JS-Syntax                  307      307  functions/lib/fanVideos.js
JS-Syntax                  112      112  functions/lib/ghostAvatarShare.js
JS-Syntax                  325      325  functions/lib/ghostCash.js
JS-Syntax                  423      423  functions/lib/ghostLabels.js
JS-Syntax                  141      141  functions/lib/ghostMedia.js
JS-Syntax                  166      166  functions/lib/ghostWallet.js
JS-Syntax                  127      127  functions/lib/gravityChatAd.js
JS-Syntax                   98       98  functions/lib/heroPoster.js
JS-Syntax                  274      274  functions/lib/heroUpload.js
JS-Syntax                  103      103  functions/lib/imageThumbnail.js
JS-Syntax                 1496     1495  functions/lib/index.js
JS-Syntax                   89       89  functions/lib/instagram_thumb.js
JS-Syntax                   71       71  functions/lib/invoiceBasis.js
JS-Syntax                  336      338  functions/lib/invoiceGenerator.js
JS-Syntax                  143      143  functions/lib/legalDeclarations.js
JS-Syntax                  221      221  functions/lib/libraryDelivery.js
JS-Syntax                   75       75  functions/lib/linkedin_thumb.js
JS-Syntax                  317      317  functions/lib/liveAvatarGeneration.js
JS-Syntax                  173      173  functions/lib/liveSpeech.js
JS-Syntax                  177      177  functions/lib/marketWallet.js
JS-Syntax                   58       58  functions/lib/mediaBasketAmounts.js
JS-Syntax                   85       85  functions/lib/mediaCardAuthentication.js
JS-Syntax                   41       41  functions/lib/mediaCartQuote.js
JS-Syntax                  640      640  functions/lib/mediaCheckout.js
JS-Syntax                  316      302  functions/lib/mediaCheckoutBasket.js
JS-Syntax                  346      314  functions/lib/mediaCheckoutReservation.js
JS-Syntax                   32       32  functions/lib/mediaCheckoutScope.js
JS-Syntax                   10       10  functions/lib/mediaCheckout_old.js
JS-Syntax                  308      308  functions/lib/mediaConnectSettlement.js
JS-Syntax                   66       66  functions/lib/mediaCreditStaging.js
JS-Syntax                 1087     1087  functions/lib/mediaDeletion.js
JS-Syntax                  261      261  functions/lib/mediaDirectAdjustments.js
JS-Syntax                  275      275  functions/lib/mediaDirectFees.js
JS-Syntax                  174      136  functions/lib/mediaDuplicatePayment.js
JS-Syntax                  137      101  functions/lib/mediaFileRelease.js
JS-Syntax                  337      337  functions/lib/mediaMaintenance.js
JS-Syntax                  289      289  functions/lib/mediaMoment.js
JS-Syntax                  451      451  functions/lib/mediaMusicLicense.js
JS-Syntax                  140      140  functions/lib/mediaMusicRights.js
JS-Syntax                  454      454  functions/lib/mediaOfferPreview.js
JS-Syntax                  180      180  functions/lib/mediaPlatformCartAdjustments.js
JS-Syntax                   94       94  functions/lib/mediaPlatformCartAmounts.js
JS-Syntax                  309      309  functions/lib/mediaPricing.js
JS-Syntax                  371      371  functions/lib/mediaPurchase.js
JS-Syntax                  130      130  functions/lib/mediaReferenceRates.js
JS-Syntax                  203      203  functions/lib/mediaSellerTax.js
JS-Syntax                  329      323  functions/lib/mediaSettlementAdjustments.js
JS-Syntax                  490      490  functions/lib/mediaTimeline.js
JS-Syntax                  169      169  functions/lib/memoryApi.js
JS-Syntax                  113      113  functions/lib/memorySourceVisibility.js
JS-Syntax                  178      178  functions/lib/metaCampaignProvision.js
JS-Syntax                   71       71  functions/lib/momentAvatarLabels.js
JS-Syntax                   98       98  functions/lib/musicRightsDeclaration.js
JSON                        38       38  functions/lib/negotiatedSellerFeeHashes.json
JS-Syntax                  150      150  functions/lib/negotiatedTariffs.js
JS-Syntax                  148      148  functions/lib/ownerAvatarListIndex.js
JS-Syntax                  343      343  functions/lib/ownerStorage.js
JS-Syntax                  200      200  functions/lib/paymentMethods.js
JS-Syntax                  446      446  functions/lib/pinecone_service.js
JS-Syntax                   54       54  functions/lib/premiumGift.js
JS-Syntax                   87       87  functions/lib/preparedAnswerIndex.js
JS-Syntax                  320      320  functions/lib/preparedContent.js
JS-Syntax                  478      475  functions/lib/promotions.js
JS-Syntax                  135      135  functions/lib/providerMedia.js
JS-Syntax                  509      509  functions/lib/publicAvatarDirectory.js
JS-Syntax                  281      281  functions/lib/purchaseConfirmation.js
JS-Syntax                  222      222  functions/lib/rag_service.js
JS-Syntax                   27       27  functions/lib/runtime.js
JS-Syntax                   94       94  functions/lib/savedCardIntent.js
JS-Syntax                   20       20  functions/lib/searchGrams.js
JS-Syntax                  139      139  functions/lib/sellerDisclosure.js
JSON                        38       38  functions/lib/sellerFeeTextHashes.json
JS-Syntax                   36       36  functions/lib/sellerFees.js
JS-Syntax                  232      232  functions/lib/sellerOnboarding.js
JS-Syntax                  215      215  functions/lib/sellerWithdrawal.js
JS-Syntax                  179      179  functions/lib/serviceCredits.js
JS-Syntax                   25       25  functions/lib/shopCheckoutRecovery.js
JS-Syntax                  315      314  functions/lib/storageSubscription.js
JS-Syntax                   76       76  functions/lib/storedVideoPreview.js
JS-Syntax                  152      152  functions/lib/stripeAccountOwner.js
JS-Syntax                  502      502  functions/lib/stripeCheckout.js
JS-Syntax                  414      414  functions/lib/stripeConnect.js
JS-Syntax                  146      146  functions/lib/stripeEnvironment.js
JS-Syntax                  100      100  functions/lib/textToSpeech.js
JS-Syntax                  249      249  functions/lib/tiktokCampaignProvision.js
JS-Syntax                  185      185  functions/lib/tiktok_prefetch.js
JS-Syntax                  657      657  functions/lib/timelineAds.js
JS-Syntax                   85       85  functions/lib/trackDuration.js
JS-Syntax                  190      190  functions/lib/trimVideo.js
JS-Syntax                  172      172  functions/lib/verifiedStillImage.js
JS-Syntax                  187      187  functions/lib/vertexAI.js
JS-Syntax                  239      239  functions/lib/videoPoster.js
JS-Syntax                  176      176  functions/lib/videoPreviewJobs.js
JS-Syntax                  129      129  functions/lib/weeklyMediaMaintenance.js
JS-Syntax                  222      222  functions/lib/x_thumb.js
JSON                      4100     4100  functions/package-lock.json
JSON                        50       50  functions/package.json
JS-Syntax                   62       62  functions/scripts/local_guest_media.cjs
TypeScript                 387      387  functions/src/accountErasure.ts
TypeScript                 113      113  functions/src/adConnectionVerification.ts
TypeScript                 153      153  functions/src/adConnections.ts
TypeScript                 159      159  functions/src/adPlatforms.ts
TypeScript                  38       38  functions/src/adProvisionTypes.ts
TypeScript                  88       88  functions/src/audioWaveform.ts
TypeScript                 436      436  functions/src/avatarAccess.ts
TypeScript                 179      179  functions/src/avatarBundleEditor.ts
TypeScript                   2        2  functions/src/avatarBundleLimits.ts
TypeScript                  83       83  functions/src/avatarBundleOffers.ts
TypeScript                 219      219  functions/src/avatarChat.ts
TypeScript                 124      124  functions/src/avatarCommunity.ts
TypeScript                 365      365  functions/src/avatarDeletion.ts
TypeScript                  68       68  functions/src/avatarFavoriteMembers.ts
TypeScript                  49       49  functions/src/avatarHttpAccess.ts
TypeScript                 227      227  functions/src/avatarMediaRevocation.ts
TypeScript                 470      470  functions/src/avatarMemoryFiles.ts
TypeScript                 186      186  functions/src/avatarModeration.ts
TypeScript                  25       25  functions/src/avatarProfileFacts.ts
TypeScript                  43       43  functions/src/avatarProfileIndex.ts
TypeScript                  32       32  functions/src/avatarPublication.ts
TypeScript                 754      685  functions/src/avatarTraining.ts
TypeScript                 436      313  functions/src/campaignAdBooking.ts
TypeScript                 111      111  functions/src/campaignAdMedia.ts
TypeScript                  82       82  functions/src/campaignApplications.ts
TypeScript                 253      253  functions/src/campaignArtistIndex.ts
TypeScript                 927      889  functions/src/campaignCart.ts
TypeScript                  19       19  functions/src/campaignCartAmounts.ts
TypeScript                  49       49  functions/src/campaignCartMediaTax.ts
TypeScript                  76       76  functions/src/campaignCatalog.ts
TypeScript                 275      173  functions/src/campaignDelivery.ts
TypeScript                 141      141  functions/src/campaignDiscovery.ts
TypeScript                 131      131  functions/src/campaignDownloads.ts
TypeScript                  48       48  functions/src/campaignInvitationChanges.ts
TypeScript                 114      114  functions/src/campaignInvoices.ts
TypeScript                 295      295  functions/src/campaignOffers.ts
TypeScript                 382      252  functions/src/campaignPayments.ts
TypeScript                  77       77  functions/src/campaignPrices.ts
TypeScript                 159      159  functions/src/campaignSeats.ts
TypeScript                  59       59  functions/src/campaignTestCheckout.ts
TypeScript                  65       65  functions/src/campaignTranslation.ts
TypeScript                  19       19  functions/src/cardSetup.ts
TypeScript                  41       41  functions/src/centWallet.ts
TypeScript                  64       64  functions/src/chatAdProvider.ts
TypeScript                 111      111  functions/src/chatAds.ts
TypeScript                   1        1  functions/src/chatCapabilities.ts
TypeScript                 122      122  functions/src/chatTurn.ts
TypeScript                 376      376  functions/src/circles.ts
TypeScript                  81       81  functions/src/commentNames.ts
TypeScript                  49       49  functions/src/config.ts
TypeScript                  98       98  functions/src/creatorAdvertising.ts
TypeScript                 199      199  functions/src/creatorLandingPages.ts
TypeScript                  78       78  functions/src/creditGifts.ts
TypeScript                 134      134  functions/src/creditPayout.ts
TypeScript                 186      186  functions/src/creditSubscriptions.ts
TypeScript                  42       42  functions/src/directChargeAccount.ts
TypeScript                 150      150  functions/src/factReview.ts
TypeScript                 214      214  functions/src/fanVideos.ts
TypeScript                  71       71  functions/src/ghostAvatarShare.ts
TypeScript                 231      231  functions/src/ghostCash.ts
TypeScript                 301      301  functions/src/ghostLabels.ts
TypeScript                  91       91  functions/src/ghostMedia.ts
TypeScript                 127      127  functions/src/ghostWallet.ts
TypeScript                  66       66  functions/src/gravityChatAd.ts
TypeScript                  56       56  functions/src/heroPoster.ts
TypeScript                 208      208  functions/src/heroUpload.ts
TypeScript                  52       52  functions/src/imageThumbnail.ts
TypeScript                1334     1334  functions/src/index.ts
TypeScript                  87       87  functions/src/instagram_thumb.ts
TypeScript                  70       70  functions/src/invoiceBasis.ts
TypeScript                 296      296  functions/src/invoiceGenerator.ts
TypeScript                  93       93  functions/src/legalDeclarations.ts
TypeScript                 156      156  functions/src/libraryDelivery.ts
TypeScript                  70       70  functions/src/linkedin_thumb.ts
TypeScript                 259      259  functions/src/liveAvatarGeneration.ts
TypeScript                 107      107  functions/src/liveSpeech.ts
TypeScript                 133      133  functions/src/marketWallet.ts
TypeScript                  47       47  functions/src/mediaBasketAmounts.ts
TypeScript                  69       69  functions/src/mediaCardAuthentication.ts
TypeScript                  40       40  functions/src/mediaCartQuote.ts
TypeScript                 508      508  functions/src/mediaCheckout.ts
TS-Syntax (Kopie)          231      231  functions/src/mediaCheckout.ts.bak
TypeScript                 228      214  functions/src/mediaCheckoutBasket.ts
TypeScript                 275      249  functions/src/mediaCheckoutReservation.ts
TypeScript                  27       27  functions/src/mediaCheckoutScope.ts
TypeScript                   7        7  functions/src/mediaCheckout_old.ts
TypeScript                 224      224  functions/src/mediaConnectSettlement.ts
TypeScript                  29       29  functions/src/mediaCreditStaging.ts
TypeScript                 947      947  functions/src/mediaDeletion.ts
TypeScript                 208      208  functions/src/mediaDirectAdjustments.ts
TypeScript                 224      224  functions/src/mediaDirectFees.ts
TypeScript                 117       84  functions/src/mediaDuplicatePayment.ts
TypeScript                 115       92  functions/src/mediaFileRelease.ts
TypeScript                 288      288  functions/src/mediaMaintenance.ts
TypeScript                 234      234  functions/src/mediaMoment.ts
TypeScript                 346      346  functions/src/mediaMusicLicense.ts
TypeScript                  93       93  functions/src/mediaMusicRights.ts
TypeScript                 361      361  functions/src/mediaOfferPreview.ts
TypeScript                 133      133  functions/src/mediaPlatformCartAdjustments.ts
TypeScript                  79       79  functions/src/mediaPlatformCartAmounts.ts
TypeScript                 245      245  functions/src/mediaPricing.ts
TypeScript                 299      299  functions/src/mediaPurchase.ts
TypeScript                  75       75  functions/src/mediaReferenceRates.ts
TypeScript                 135      135  functions/src/mediaSellerTax.ts
TypeScript                 253      248  functions/src/mediaSettlementAdjustments.ts
TypeScript                 407      407  functions/src/mediaTimeline.ts
TypeScript                 152      152  functions/src/memoryApi.ts
TypeScript                  96       96  functions/src/memorySourceVisibility.ts
TypeScript                 181      181  functions/src/metaCampaignProvision.ts
TypeScript                  31       31  functions/src/momentAvatarLabels.ts
TypeScript                  96       96  functions/src/musicRightsDeclaration.ts
JSON                        38       38  functions/src/negotiatedSellerFeeHashes.json
TypeScript                 101      101  functions/src/negotiatedTariffs.ts
TypeScript                 119      119  functions/src/ownerAvatarListIndex.ts
TypeScript                 271      271  functions/src/ownerStorage.ts
TypeScript                 158      158  functions/src/paymentMethods.ts
TypeScript                 473      473  functions/src/pinecone_service.ts
TypeScript                  48       48  functions/src/premiumGift.ts
TypeScript                  46       46  functions/src/preparedAnswerIndex.ts
TypeScript                 246      246  functions/src/preparedContent.ts
TypeScript                 352      351  functions/src/promotions.ts
TypeScript                  80       80  functions/src/providerMedia.ts
TypeScript                 455      455  functions/src/publicAvatarDirectory.ts
TypeScript                 206      206  functions/src/purchaseConfirmation.ts
TypeScript                 279      279  functions/src/rag_service.ts
TypeScript                  20       20  functions/src/runtime.ts
TypeScript                  53       53  functions/src/savedCardIntent.ts
TypeScript                  15       15  functions/src/searchGrams.ts
TypeScript                  96       96  functions/src/sellerDisclosure.ts
JSON                        38       38  functions/src/sellerFeeTextHashes.json
TypeScript                  26       26  functions/src/sellerFees.ts
TypeScript                 171      171  functions/src/sellerOnboarding.ts
TypeScript                 158      158  functions/src/sellerWithdrawal.ts
TypeScript                 151      151  functions/src/serviceCredits.ts
TypeScript                  20       20  functions/src/shopCheckoutRecovery.ts
TypeScript                 238      237  functions/src/storageSubscription.ts
TypeScript                  32       32  functions/src/storedVideoPreview.ts
TypeScript                 105      105  functions/src/stripeAccountOwner.ts
TypeScript                 370      370  functions/src/stripeCheckout.ts
TypeScript                 359      359  functions/src/stripeConnect.ts
TypeScript                  91       91  functions/src/stripeEnvironment.ts
TypeScript                 121      121  functions/src/textToSpeech.ts
TypeScript                 261      261  functions/src/tiktokCampaignProvision.ts
TypeScript                 137      137  functions/src/tiktok_prefetch.ts
TypeScript                 473      473  functions/src/timelineAds.ts
TypeScript                  68       68  functions/src/trackDuration.ts
TypeScript                 137      137  functions/src/trimVideo.ts
TypeScript                 102      102  functions/src/verifiedStillImage.ts
TypeScript                 227      227  functions/src/vertexAI.ts
TypeScript                 185      185  functions/src/videoPoster.ts
TypeScript                 128      128  functions/src/videoPreviewJobs.ts
TypeScript                  84       84  functions/src/weeklyMediaMaintenance.ts
TypeScript                 180      180  functions/src/x_thumb.ts
JS-Syntax                  104      104  functions/test/ad_connections.test.cjs
JS-Syntax                 1177     1177  functions/test/app_navigation_browser.test.cjs
JS-Syntax                  115      115  functions/test/audit_runtime.test.cjs
JS-Syntax                  536      536  functions/test/avatar_access_moderation.test.cjs
JS-Syntax                  685      628  functions/test/avatar_bundle_checkout.test.cjs
JS-Syntax                  107      107  functions/test/avatar_bundle_editor.test.cjs
JS-Syntax                  118      118  functions/test/avatar_community.test.cjs
JS-Syntax                  156      156  functions/test/avatar_deletion.test.cjs
JS-Syntax                  344      344  functions/test/avatar_memory_files.test.cjs
JS-Syntax                   84       84  functions/test/avatar_profile_index.test.cjs
JS-Syntax                  955      906  functions/test/avatar_training.test.cjs
JS-Syntax                  305      162  functions/test/campaign_ad_booking.test.cjs
JS-Syntax                   29       29  functions/test/campaign_ad_media.test.cjs
JS-Syntax                   53       53  functions/test/campaign_artist_search.test.cjs
JS-Syntax                  132      132  functions/test/campaign_checkout_session.test.cjs
JS-Syntax                  319      299  functions/test/campaign_downloads.test.cjs
JS-Syntax                 1092     1004  functions/test/campaign_editions.test.cjs
JS-Syntax                   76       76  functions/test/campaign_invoices.test.cjs
JS-Syntax                   70       70  functions/test/campaign_shop_locales.test.cjs
JS-Syntax                  919      919  functions/test/campaign_storefront_browser.test.cjs
JS-Syntax                   87       87  functions/test/campaign_test_checkout.test.cjs
JS-Syntax                   65       65  functions/test/chat_ad_report_browser.test.cjs
JS-Syntax                  175      175  functions/test/chat_ads.test.cjs
JS-Syntax                  133      133  functions/test/chat_retention.test.cjs
JS-Syntax                   38       38  functions/test/chat_speech_confirmation.test.cjs
JS-Syntax                  264      264  functions/test/chat_turn.test.cjs
JS-Syntax                  249      249  functions/test/circles.test.cjs
JS-Syntax                  196      196  functions/test/comment_heart_rules.test.cjs
JS-Syntax                  115      115  functions/test/comment_names.test.cjs
JS-Syntax                   94       83  functions/test/creator_advertising.test.cjs
JS-Syntax                  975      975  functions/test/creator_landing_browser.test.cjs
JS-Syntax                  211      211  functions/test/creator_landing_pages.test.cjs
JS-Syntax                  248      248  functions/test/credit_shop_payout.test.cjs
JS-Syntax                  239      239  functions/test/credit_subscriptions.test.cjs
JS-Syntax                   86       86  functions/test/direct_memory_text.test.cjs
JS-Syntax                  137      137  functions/test/fan_videos.test.cjs
JS-Syntax                   10       10  functions/test/fanclub_runtime/index.cjs
JSON                         1        1  functions/test/fanclub_runtime/package.json
JS-Syntax                   63       63  functions/test/ghost_admin_browser.test.cjs
JS-Syntax                  266      266  functions/test/ghost_labels.test.cjs
JS-Syntax                  104      104  functions/test/guest_avatar_discovery.test.cjs
JS-Syntax                  256      256  functions/test/hero_upload.test.cjs
JS-Syntax                   69       69  functions/test/legal_declaration_browser.test.cjs
JS-Syntax                   92       92  functions/test/library_pages.test.cjs
JS-Syntax                  283      283  functions/test/live_avatar_handoff.test.cjs
JS-Syntax                  588      543  functions/test/live_release_checks.test.cjs
JS-Syntax                  152      152  functions/test/localMediaStripe.cjs
JS-Syntax                  114      114  functions/test/market_settlement.test.cjs
JS-Syntax                  148      148  functions/test/media_card_authentication.test.cjs
JS-Syntax                  219      193  functions/test/media_checkout_reservation.test.cjs
JS-Syntax                  147      147  functions/test/media_connect_settlement.test.cjs
JS-Syntax                  338      338  functions/test/media_credit_original.test.cjs
JS-Syntax                  123      123  functions/test/media_declarations.test.cjs
JS-Syntax                  211      211  functions/test/media_direct_fees.test.cjs
JS-Syntax                  136      125  functions/test/media_invoice_library.test.cjs
JS-Syntax                  395      386  functions/test/media_maintenance.test.cjs
JS-Syntax                  223      223  functions/test/media_music_license.test.cjs
JS-Syntax                  200      200  functions/test/media_music_rights.test.cjs
JS-Syntax                  248      248  functions/test/media_offer_preview.test.cjs
JS-Syntax                  300      294  functions/test/media_purchase.test.cjs
JS-Syntax                  131      131  functions/test/media_timeline_legacy.test.cjs
JS-Syntax                   43       43  functions/test/memory_retrieval.test.cjs
JS-Syntax                  100      100  functions/test/meta_campaign_provision.test.cjs
JS-Syntax                   28       28  functions/test/music_rights_fixture.cjs
JS-Syntax                   88       88  functions/test/music_tariff_admin_browser.test.cjs
JS-Syntax                  256      256  functions/test/negotiated_music_tariffs.test.cjs
JS-Syntax                  425      425  functions/test/owner_avatar_connection.test.cjs
JS-Syntax                   64       64  functions/test/owner_avatar_pager.test.cjs
JS-Syntax                  158      158  functions/test/premium_gift.test.cjs
JS-Syntax                  168      168  functions/test/private_video_cache.test.cjs
JS-Syntax                  122      122  functions/test/profile_access.test.cjs
JS-Syntax                  257      257  functions/test/public_name_search.test.cjs
JS-Syntax                  159      159  functions/test/public_owner_erasure.test.cjs
JS-Syntax                  111      111  functions/test/purchase_confirmation_delivery.test.cjs
JS-Syntax                   32       32  functions/test/raw_memory_visibility.test.cjs
JS-Syntax                  226      226  functions/test/seller_onboarding_wallet.test.cjs
JS-Syntax                  196      196  functions/test/seller_timeline_guards.test.cjs
JS-Syntax                   17       17  functions/test/service_credit_refund.test.cjs
JS-Syntax                  146      146  functions/test/storage_erasure.test.cjs
JS-Syntax                  261      245  functions/test/storage_legal.test.cjs
JS-Syntax                  194      194  functions/test/tiktok_campaign_provision.test.cjs
JS-Syntax                  153      153  functions/test/timeline_ads.test.cjs
JS-Syntax                   70       70  functions/test/trim_video.test.cjs
JSON                        19       19  functions/tsconfig.json
Textkontrolle               14       14  functions_memory/.dockerignore
Textkontrolle               28       28  functions_memory/Dockerfile
JS-Syntax                   34       34  functions_memory/lib/index.js
JS-Syntax                  194      194  functions_memory/lib/memoryApi.js
JSON                      1965     1965  functions_memory/package-lock.json
JSON                        23       23  functions_memory/package.json
TypeScript                  33       33  functions_memory/src/index.ts
JSON                        16       16  functions_memory/tsconfig.json
Textkontrolle                2        2  gcf_memory_py/Procfile
Python-AST                  52       52  gcf_memory_py/app.py
Python-AST                  31       31  gcf_memory_py/main.py
Python-AST                 262      262  gcf_memory_py/memory_import.py
Python-AST                  25       25  gcf_memory_py/owner_access.py
Textkontrolle                4        4  gcf_memory_py/requirements.txt
Textkontrolle                1        1  gcf_memory_worker/Procfile
Python-AST                  31       31  gcf_memory_worker/app.py
Python-AST                 262      262  gcf_memory_worker/memory_import.py
Python-AST                  25       25  gcf_memory_worker/owner_access.py
Textkontrolle                4        4  gcf_memory_worker/requirements.txt
Textkontrolle               22       22  gcf_ots_py/Dockerfile
Textkontrolle                8        8  gcf_ots_py/Procfile
Python-AST                  89       89  gcf_ots_py/app.py
Textkontrolle                6        6  gcf_ots_py/requirements.txt
JS-Syntax                   14       14  get_access_token.js
Apple-Format                26       26  ios/Flutter/AppFrameworkInfo.plist
Textkontrolle                2        2  ios/Flutter/Debug.xcconfig
Textkontrolle               14       14  ios/Flutter/Generated.xcconfig
Textkontrolle                2        2  ios/Flutter/Release.xcconfig
Shell-Syntax                13       13  ios/Flutter/flutter_export_environment.sh
Ruby-Syntax                126      126  ios/Podfile
Textkontrolle             1805     1805  ios/Podfile.lock
Swift-Parser                13       13  ios/Runner/AppDelegate.swift
XML                         37       37  ios/Runner/Base.lproj/LaunchScreen.storyboard
XML                         26       26  ios/Runner/Base.lproj/Main.storyboard
Textkontrolle               19       19  ios/Runner/GeneratedPluginRegistrant.h
Textkontrolle              217      217  ios/Runner/GeneratedPluginRegistrant.m
Apple-Format                53       53  ios/Runner/Info.plist
Textkontrolle                1        1  ios/Runner/Runner-Bridging-Header.h
Apple-Format               795      795  ios/Runner.xcodeproj/project.pbxproj
XML                          7        7  ios/Runner.xcodeproj/project.xcworkspace/contents.xcworkspacedata
Apple-Format                 8        8  ios/Runner.xcodeproj/project.xcworkspace/xcshareddata/IDEWorkspaceChecks.plist
XML                        101      101  ios/Runner.xcodeproj/xcshareddata/xcschemes/Runner.xcscheme
XML                         10       10  ios/Runner.xcworkspace/contents.xcworkspacedata
Swift-Parser                12       12  ios/RunnerTests/RunnerTests.swift
Dart-Analyzer              189      189  lib/auth_gate.dart
Dart-Analyzer                1        1  lib/boot/engineering_notes.dart
Dart-Analyzer               12       12  lib/config/public_client_settings.dart
Dart-Analyzer               20       20  lib/config.dart
Dart-Analyzer              213      213  lib/data/countries.dart
Dart-Analyzer               81       81  lib/firebase_options.dart
Dart-Analyzer               88       88  lib/firebase_options_dev.dart
Dart-Analyzer               81       81  lib/firebase_options_hauau_prod.dart
Dart-Analyzer                5        5  lib/helpers/fan_camera.dart
Dart-Analyzer              154      154  lib/helpers/fan_camera_web.dart
Dart-Analyzer                2        2  lib/helpers/web_audio_recorder.dart
Dart-Analyzer               11       11  lib/helpers/web_audio_recorder_stub.dart
Dart-Analyzer               74       74  lib/helpers/web_audio_recorder_web.dart
Dart-Analyzer             1131     1131  lib/main.dart
Dart-Analyzer               10       10  lib/main_dev.dart
Dart-Analyzer                8        8  lib/main_prod.dart
Dart-Analyzer              450      450  lib/models/avatar_data.dart
Dart-Analyzer              215      215  lib/models/earnings_model.dart
Dart-Analyzer              151      151  lib/models/hauau_legal_text.dart
Dart-Analyzer               66       66  lib/models/legal_page.dart
Dart-Analyzer              414      414  lib/models/media_models.dart
Dart-Analyzer               96       96  lib/models/media_money.dart
Dart-Analyzer               89       89  lib/models/moment.dart
Dart-Analyzer               77       77  lib/models/playlist_media_links.dart
Dart-Analyzer              298      298  lib/models/playlist_models.dart
Dart-Analyzer              225      225  lib/models/profile_media.dart
Dart-Analyzer               36       36  lib/models/shared_moment.dart
Dart-Analyzer              404      404  lib/models/transaction_model.dart
Dart-Analyzer              293      293  lib/models/user_profile.dart
Dart-Analyzer             1571     1571  lib/screens/auth_screen.dart
Dart-Analyzer              876      876  lib/screens/avatar_access_management.dart
Dart-Analyzer              705      705  lib/screens/avatar_bundle_editor.dart
Dart-Analyzer             5973     5973  lib/screens/avatar_chat_screen.dart
Dart-Analyzer              251      251  lib/screens/avatar_creation_screen.dart
Dart-Analyzer            10676    10676  lib/screens/avatar_details_screen.dart
Dart-Analyzer              227      227  lib/screens/avatar_editor_screen.dart
Dart-Analyzer             1739     1739  lib/screens/avatar_list_screen.dart
Dart-Analyzer              362      362  lib/screens/avatar_media_setup_screen.dart
Dart-Analyzer              450      450  lib/screens/avatar_review_facts_screen.dart
Dart-Analyzer              745      745  lib/screens/avatar_upload_memories_screen.dart
Dart-Analyzer              176      176  lib/screens/bol_screen.dart
Dart-Analyzer              412      412  lib/screens/circle_comments.dart
Dart-Analyzer              460      460  lib/screens/circle_editor.dart
Dart-Analyzer              586      586  lib/screens/circle_post_screen.dart
Dart-Analyzer              433      433  lib/screens/circles_screen.dart
Dart-Analyzer              986      986  lib/screens/credits_shop_screen.dart
Dart-Analyzer              274      274  lib/screens/credits_usage_screen.dart
Dart-Analyzer              257      257  lib/screens/debug_auth_screen.dart
Dart-Analyzer              213      213  lib/screens/deferred_avatar_chat.dart
Dart-Analyzer               33       33  lib/screens/deferred_fan_videos.dart
Dart-Analyzer              745      745  lib/screens/explore_avatar_card.dart
Dart-Analyzer             3836     3836  lib/screens/explore_screen.dart
Dart-Analyzer              934      934  lib/screens/fan_videos_screen.dart
Dart-Analyzer             2249     2249  lib/screens/favorites_screen.dart
Dart-Analyzer              224      224  lib/screens/firebase_test_screen.dart
Dart-Analyzer              793      793  lib/screens/ghost_labels_screen.dart
Dart-Analyzer              814      814  lib/screens/hero_chat_screen.dart
Dart-Analyzer             1519     1519  lib/screens/home_navigation_screen.dart
Dart-Analyzer              525      525  lib/screens/language_screen.dart
Dart-Analyzer              401      401  lib/screens/legal_page_screen.dart
Dart-Analyzer               42       42  lib/screens/main_navigation_screen.dart
Dart-Analyzer             7506     7506  lib/screens/media_gallery_screen.dart
Dart-Analyzer              974      974  lib/screens/moments_screen.dart
Dart-Analyzer              895      895  lib/screens/payment_methods_screen.dart
Dart-Analyzer              490      490  lib/screens/payment_overview_screen.dart
Dart-Analyzer             1649     1649  lib/screens/playlist_list_screen.dart
Dart-Analyzer              689      689  lib/screens/playlist_media_assets_screen.dart
Dart-Analyzer             2152     2152  lib/screens/playlist_scheduler_screen.dart
Dart-Analyzer             2772     2772  lib/screens/playlist_timeline_screen.dart
Dart-Analyzer             2622     2622  lib/screens/private_avatar_screen.dart
Dart-Analyzer               77       77  lib/screens/public_avatar_entry_screen.dart
Dart-Analyzer              396      396  lib/screens/seller_sales_screen.dart
Dart-Analyzer              118      118  lib/screens/sonic_video_page.dart
Dart-Analyzer              403      403  lib/screens/sunriza_content_screen.dart
Dart-Analyzer              897      897  lib/screens/transactions_screen.dart
Dart-Analyzer               92       92  lib/screens/user_profile_public_screen.dart
Dart-Analyzer             1624     1624  lib/screens/user_profile_screen.dart
Dart-Analyzer              322      322  lib/screens/welcome_screen.dart
Dart-Analyzer              208      208  lib/services/account_profile_documents.dart
Dart-Analyzer               87       87  lib/services/admin_navigation.dart
Dart-Analyzer              128      128  lib/services/audio_cover_draft.dart
Dart-Analyzer              182      182  lib/services/audio_cover_service.dart
Dart-Analyzer               32       32  lib/services/audio_player_service.dart
Dart-Analyzer              396      396  lib/services/auth_service.dart
Dart-Analyzer              169      169  lib/services/avatar_bundle_service.dart
Dart-Analyzer              174      174  lib/services/avatar_chat_turn.dart
Dart-Analyzer              385      385  lib/services/avatar_comment_page.dart
Dart-Analyzer              146      146  lib/services/avatar_guide_draft.dart
Dart-Analyzer              111      111  lib/services/avatar_info_draft.dart
Dart-Analyzer              458      458  lib/services/avatar_section_session.dart
Dart-Analyzer              898      898  lib/services/avatar_service.dart
Dart-Analyzer               55       55  lib/services/avatar_social_accounts.dart
Dart-Analyzer              162      162  lib/services/avatar_training_service.dart
Dart-Analyzer               72       72  lib/services/bithuman_service.dart
Dart-Analyzer                5        5  lib/services/chat_capabilities.dart
Dart-Analyzer              140      140  lib/services/circle_service.dart
Dart-Analyzer              430      430  lib/services/cloud_vision_service.dart
Dart-Analyzer               48       48  lib/services/comment_names.dart
Dart-Analyzer              132      132  lib/services/comment_writes.dart
Dart-Analyzer               89       89  lib/services/credits_service.dart
Dart-Analyzer              167      167  lib/services/doc_thumb_service.dart
Dart-Analyzer               91       91  lib/services/dynamics_service_modal.dart
Dart-Analyzer               54       54  lib/services/elevenlabs_service.dart
Dart-Analyzer               47       47  lib/services/entry_heart_writes.dart
Dart-Analyzer              121      121  lib/services/env_service.dart
Dart-Analyzer              139      139  lib/services/fact_review_service.dart
Dart-Analyzer               88       88  lib/services/fan_video_service.dart
Dart-Analyzer              132      132  lib/services/favorite_access_window.dart
Dart-Analyzer              345      345  lib/services/feed_count_window.dart
Dart-Analyzer              172      172  lib/services/feed_hero_lookahead.dart
Dart-Analyzer               55       55  lib/services/firebase_diagnostics.dart
Dart-Analyzer                8        8  lib/services/firebase_http_headers.dart
Dart-Analyzer              765      765  lib/services/firebase_storage_service.dart
Dart-Analyzer              195      195  lib/services/gallery_media_upload.dart
Dart-Analyzer              220      220  lib/services/gallery_session_cache.dart
Dart-Analyzer              672      672  lib/services/gallery_upload_recovery.dart
Dart-Analyzer               95       95  lib/services/geo_service.dart
Dart-Analyzer               66       66  lib/services/ghost_avatar_share.dart
Dart-Analyzer               29       29  lib/services/ghost_credit_service.dart
Dart-Analyzer               12       12  lib/services/ghost_share_device.dart
Dart-Analyzer               83       83  lib/services/gravity_chat_ad.dart
Dart-Analyzer               49       49  lib/services/hero_media_preference.dart
Dart-Analyzer              211      211  lib/services/language_service.dart
Dart-Analyzer              134      134  lib/services/legal_service.dart
Dart-Analyzer               51       51  lib/services/lipsync/file_based_strategy.dart
Dart-Analyzer               25       25  lib/services/lipsync/lipsync_factory.dart
Dart-Analyzer               35       35  lib/services/lipsync/lipsync_strategy.dart
Dart-Analyzer              500      500  lib/services/lipsync/streaming_strategy.dart
Dart-Analyzer              317      317  lib/services/livekit_service.dart
Dart-Analyzer               74       74  lib/services/localization_service.dart
Dart-Analyzer              144      144  lib/services/media_checkout_return.dart
Dart-Analyzer              975      944  lib/services/media_purchase_service.dart
Dart-Analyzer               60       60  lib/services/media_revision.dart
Dart-Analyzer              222      222  lib/services/media_rights.dart
Dart-Analyzer              479      479  lib/services/media_service.dart
Dart-Analyzer              379      379  lib/services/media_upload_service.dart
Dart-Analyzer              426      426  lib/services/member_home_owner_pages.dart
Dart-Analyzer               52       52  lib/services/moment_page_enrichment.dart
Dart-Analyzer              387      387  lib/services/moments_service.dart
Dart-Analyzer              814      814  lib/services/owner_avatar_pager.dart
Dart-Analyzer              213      213  lib/services/owner_list_projection.dart
Dart-Analyzer              599      599  lib/services/owner_start_session.dart
Dart-Analyzer               50       50  lib/services/owner_storage.dart
Dart-Analyzer               58       58  lib/services/playlist_cover_draft.dart
Dart-Analyzer             1044     1044  lib/services/playlist_service.dart
Dart-Analyzer               28       28  lib/services/prepared_content.dart
Dart-Analyzer              528      528  lib/services/private_favorite_access.dart
Dart-Analyzer              295      295  lib/services/profile_media_update.dart
Dart-Analyzer              148      148  lib/services/profile_video_export.dart
Dart-Analyzer             1072     1072  lib/services/public_avatar_service.dart
Dart-Analyzer               65       65  lib/services/shared_moments_service.dart
Dart-Analyzer               49       49  lib/services/stt_service.dart
Dart-Analyzer              196      196  lib/services/timeline_cart.dart
Dart-Analyzer              305      305  lib/services/user_service.dart
Dart-Analyzer              223      223  lib/services/video_stream_service.dart
Dart-Analyzer              832      832  lib/services/video_trim_service.dart
Dart-Analyzer               31       31  lib/theme/app_layout.dart
Dart-Analyzer              116      116  lib/theme/app_theme.dart
Dart-Analyzer               60       60  lib/utils/playlist_time_utils.dart
Dart-Analyzer               50       50  lib/web/avatar_start_slot_web.dart
Dart-Analyzer              128      128  lib/web/avatar_toolbar_web.dart
Dart-Analyzer                3        3  lib/web/gallery_preview_store_stub.dart
Dart-Analyzer               84       84  lib/web/gallery_preview_store_web.dart
Dart-Analyzer               38       38  lib/web/ghost_share_device_web.dart
Dart-Analyzer              853      853  lib/web/guest_reload_video_web.dart
Dart-Analyzer               91       91  lib/web/landing_video_web.dart
Dart-Analyzer               77       77  lib/web/list_video_frame_web.dart
Dart-Analyzer               27       27  lib/web/poster_request_web.dart
Dart-Analyzer              683      683  lib/web/private_gallery_surface_web.dart
Dart-Analyzer              188      188  lib/web/profile_clip_surface_web.dart
Dart-Analyzer              138      138  lib/web/profile_clip_timeline_web.dart
Dart-Analyzer               60       60  lib/web/profile_image_scroll_region_web.dart
Dart-Analyzer                3        3  lib/web/web_helpers.dart
Dart-Analyzer              636      636  lib/web/web_helpers_stub.dart
Dart-Analyzer             2549     2549  lib/web/web_helpers_web.dart
Dart-Analyzer              124      124  lib/widgets/account_session_view.dart
Dart-Analyzer              430      430  lib/widgets/app_drawer.dart
Dart-Analyzer              232      232  lib/widgets/avatar_bookmark.dart
Dart-Analyzer              154      154  lib/widgets/avatar_bottom_nav_bar.dart
Dart-Analyzer             1501     1501  lib/widgets/avatar_community.dart
Dart-Analyzer              207      207  lib/widgets/avatar_directory_search.dart
Dart-Analyzer              140      140  lib/widgets/avatar_fanclub.dart
Dart-Analyzer               56       56  lib/widgets/avatar_feed_profiles.dart
Dart-Analyzer               82       82  lib/widgets/avatar_feed_toolbar.dart
Dart-Analyzer               43       43  lib/widgets/avatar_list_portraits.dart
Dart-Analyzer              134      134  lib/widgets/avatar_nav_bar.dart
Dart-Analyzer               97       97  lib/widgets/avatar_overlay.dart
Dart-Analyzer              238      238  lib/widgets/avatar_profile_fields.dart
Dart-Analyzer              318      318  lib/widgets/avatar_social/avatar_social_menu.dart
Dart-Analyzer              123      123  lib/widgets/avatar_social/instagram.dart
Dart-Analyzer              190      190  lib/widgets/avatar_social/instagram_post_grid.dart
Dart-Analyzer              173      173  lib/widgets/avatar_social/linkedin.dart
Dart-Analyzer               88       88  lib/widgets/avatar_social/social_dialog.dart
Dart-Analyzer               26       26  lib/widgets/avatar_social/social_feed_overlay.dart
Dart-Analyzer               55       55  lib/widgets/avatar_social/social_overlay_frame.dart
Dart-Analyzer              326      326  lib/widgets/avatar_social/tiktok.dart
Dart-Analyzer               96       96  lib/widgets/avatar_social/tiktok_post_grid.dart
Dart-Analyzer              118      118  lib/widgets/avatar_social/x.dart
Dart-Analyzer              302      302  lib/widgets/avatar_timeline_player.dart
Dart-Analyzer              153      153  lib/widgets/avatar_toolbar.dart
Dart-Analyzer              376      376  lib/widgets/campaign_entry.dart
Dart-Analyzer              287      287  lib/widgets/chat_ad_banner.dart
Dart-Analyzer              166      166  lib/widgets/chat_bubbles/avatar_message_bubble.dart
Dart-Analyzer              170      170  lib/widgets/chat_bubbles/user_message_bubble.dart
Dart-Analyzer              493      493  lib/widgets/chat_hero_video.dart
Dart-Analyzer              121      121  lib/widgets/circle_ad_booking.dart
Dart-Analyzer                9        9  lib/widgets/circle_cover_image.dart
Dart-Analyzer               71       71  lib/widgets/community_surface_native.dart
Dart-Analyzer              524      524  lib/widgets/community_surface_web.dart
Dart-Analyzer               35       35  lib/widgets/confirmed_account_profile.dart
Dart-Analyzer               54       54  lib/widgets/custom_currency_select.dart
Dart-Analyzer              169      169  lib/widgets/custom_date_field.dart
Dart-Analyzer               78       78  lib/widgets/custom_dropdown.dart
Dart-Analyzer              133      133  lib/widgets/custom_price_field.dart
Dart-Analyzer              327      327  lib/widgets/custom_text_field.dart
Dart-Analyzer              101      101  lib/widgets/deferred_route.dart
Dart-Analyzer              488      488  lib/widgets/expansion_tiles/dynamics_expansion_tile.dart
Dart-Analyzer              779      779  lib/widgets/expansion_tiles/dynamics_item_tile.dart
Dart-Analyzer               59       59  lib/widgets/expansion_tiles/expansion_tile_base.dart
Dart-Analyzer              105      105  lib/widgets/expansion_tiles/greeting_text_expansion_tile.dart
Dart-Analyzer              320      320  lib/widgets/expansion_tiles/live_avatar_tile.dart
Dart-Analyzer               64       64  lib/widgets/expansion_tiles/person_data_expansion_tile.dart
Dart-Analyzer             2766     2766  lib/widgets/expansion_tiles/social_media_expansion_tile.dart
Dart-Analyzer              153      153  lib/widgets/expansion_tiles/texts_expansion_tile.dart
Dart-Analyzer              168      168  lib/widgets/expansion_tiles/voice_selection_expansion_tile.dart
Dart-Analyzer              109      109  lib/widgets/first_avatar_intro.dart
Dart-Analyzer              219      219  lib/widgets/gallery_storage_usage.dart
Dart-Analyzer              135      135  lib/widgets/gmbc_buttons.dart
Dart-Analyzer              321      321  lib/widgets/guest_avatar_discovery.dart
Dart-Analyzer               67       67  lib/widgets/hero_chat_fab_button.dart
Dart-Analyzer              402      402  lib/widgets/hero_chat_icon_picker.dart
Dart-Analyzer              197      197  lib/widgets/hero_sound_button.dart
Dart-Analyzer               79       79  lib/widgets/home_directory_intro.dart
Dart-Analyzer               89       89  lib/widgets/home_tab_bar.dart
Dart-Analyzer               33       33  lib/widgets/immediate_delivery_consent.dart
Dart-Analyzer               30       30  lib/widgets/legal/contract_links.dart
Dart-Analyzer               33       33  lib/widgets/legal/imprint.dart
Dart-Analyzer               80       80  lib/widgets/legal/legal_static_page.dart
Dart-Analyzer               33       33  lib/widgets/legal/privacy.dart
Dart-Analyzer               36       36  lib/widgets/legal/terms.dart
Dart-Analyzer              210      210  lib/widgets/liveportrait_canvas.dart
Dart-Analyzer               79       79  lib/widgets/media/audio_cover_icon_stack.dart
Dart-Analyzer              779      779  lib/widgets/media/audio_cover_images_overlay.dart
Dart-Analyzer              229      229  lib/widgets/media/audio_cover_rotation_widget.dart
Dart-Analyzer              313      313  lib/widgets/media/avatar_setup_preview.dart
Dart-Analyzer              132      132  lib/widgets/media/blur_pixelation_filter.dart
Dart-Analyzer               31       31  lib/widgets/media/confirm_playlist_asset_removal.dart
Dart-Analyzer             1008     1008  lib/widgets/media/details/details_image_media_section.dart
Dart-Analyzer              234      234  lib/widgets/media/details/details_media_navigation_bar.dart
Dart-Analyzer               72       72  lib/widgets/media/details/details_media_tab_button.dart
Dart-Analyzer             1050     1050  lib/widgets/media/details/details_video_media_section.dart
Dart-Analyzer               99       99  lib/widgets/media/gallery_audio_controls.dart
Dart-Analyzer              185      185  lib/widgets/media/gallery_network_thumbnail.dart
Dart-Analyzer              253      253  lib/widgets/media/gallery_video_poster.dart
Dart-Analyzer              238      238  lib/widgets/media/instagram_reel_embed.dart
Dart-Analyzer               98       98  lib/widgets/media/media_progress_dialog.dart
Dart-Analyzer               31       31  lib/widgets/media/parental_advisory.dart
Dart-Analyzer              174      174  lib/widgets/media/playlist_audio.dart
Dart-Analyzer              216      216  lib/widgets/media/profile_image_crop_dialog.dart
Dart-Analyzer              840      840  lib/widgets/media/profile_video_clip_dialog.dart
Dart-Analyzer              318      318  lib/widgets/media/song_preview_button.dart
Dart-Analyzer               95       95  lib/widgets/media/timeline_audio_slider.dart
Dart-Analyzer             1225     1225  lib/widgets/media/timeline_media_overlay.dart
Dart-Analyzer              445      445  lib/widgets/media/timeline_media_slider.dart
Dart-Analyzer               66       66  lib/widgets/media/timeline_preview_source.dart
Dart-Analyzer              493      493  lib/widgets/media_music_rights.dart
Dart-Analyzer              120      120  lib/widgets/media_price_amount.dart
Dart-Analyzer              849      849  lib/widgets/media_price_editor.dart
Dart-Analyzer              917      910  lib/widgets/media_purchase_dialog.dart
Dart-Analyzer              418      418  lib/widgets/media_upload_widget.dart
Dart-Analyzer              359      359  lib/widgets/moment_viewer.dart
Dart-Analyzer               40      190  lib/widgets/password_gate.dart
Dart-Analyzer              249      249  lib/widgets/payment_method_selector.dart
Dart-Analyzer              105      105  lib/widgets/playlist_cover_image.dart
Dart-Analyzer              150      150  lib/widgets/playlist_route.dart
Dart-Analyzer              142      142  lib/widgets/playlist_schedule_summary.dart
Dart-Analyzer              638      638  lib/widgets/prepared_answers.dart
Dart-Analyzer              578      578  lib/widgets/prepared_voice_button.dart
Dart-Analyzer               78       78  lib/widgets/primary_button.dart
Dart-Analyzer              287      287  lib/widgets/profile_contact_fields.dart
Dart-Analyzer               95       95  lib/widgets/purchase_receipt_button.dart
Dart-Analyzer              133      133  lib/widgets/purchase_success_dialog.dart
Dart-Analyzer              109      109  lib/widgets/responsive_content_wrapper.dart
Dart-Analyzer               48       48  lib/widgets/safe_network_image.dart
Dart-Analyzer              557      557  lib/widgets/seller_disclosure.dart
Dart-Analyzer              195      195  lib/widgets/status_widget.dart
Dart-Analyzer               82       82  lib/widgets/sticky_avatar_nav.dart
Dart-Analyzer              286      279  lib/widgets/storage_plan_card.dart
Dart-Analyzer              102      102  lib/widgets/text_input_widget.dart
Dart-Analyzer              721      721  lib/widgets/timeline_ad_slot.dart
Dart-Analyzer              936      907  lib/widgets/timeline_cart_sheet.dart
Dart-Analyzer              684      684  lib/widgets/timeline_items_sheet.dart
Dart-Analyzer              353      353  lib/widgets/timeline_offer_dialog.dart
Dart-Analyzer              594      594  lib/widgets/timeline_product_row.dart
Dart-Analyzer             1580     1580  lib/widgets/vertical_media_feed.dart
Dart-Analyzer              166      166  lib/widgets/video_player_widget.dart
Dart-Analyzer               10       10  lib/widgets/viseme_mixer.dart
Dart-Analyzer               67       67  lib/widgets/voice_clone_consent_dialog.dart
Dart-Analyzer               82       82  lib/widgets/voice_offer_button.dart
Dart-Analyzer              111      111  lib/widgets/youtube_player_web.dart
Textkontrolle              128      128  linux/CMakeLists.txt
Textkontrolle               88       88  linux/flutter/CMakeLists.txt
Textkontrolle               35       35  linux/flutter/generated_plugin_registrant.cc
Textkontrolle               15       15  linux/flutter/generated_plugin_registrant.h
Textkontrolle               30       30  linux/flutter/generated_plugins.cmake
Textkontrolle               26       26  linux/runner/CMakeLists.txt
Textkontrolle                6        6  linux/runner/main.cc
Textkontrolle              144      144  linux/runner/my_application.cc
Textkontrolle               18       18  linux/runner/my_application.h
Textkontrolle               23       23  livekit.yaml
Textkontrolle                2        2  macos/Flutter/Flutter-Debug.xcconfig
Textkontrolle                2        2  macos/Flutter/Flutter-Release.xcconfig
Swift-Parser                62       62  macos/Flutter/GeneratedPluginRegistrant.swift
Ruby-Syntax                 71       71  macos/Podfile
Textkontrolle             1677     1677  macos/Podfile.lock
Swift-Parser                13       13  macos/Runner/AppDelegate.swift
XML                        343      343  macos/Runner/Base.lproj/MainMenu.xib
Textkontrolle               14       14  macos/Runner/Configs/AppInfo.xcconfig
Textkontrolle                2        2  macos/Runner/Configs/Debug.xcconfig
Textkontrolle                2        2  macos/Runner/Configs/Release.xcconfig
Textkontrolle               13       13  macos/Runner/Configs/Warnings.xcconfig
Apple-Format                22       22  macos/Runner/DebugProfile.entitlements
Apple-Format                36       36  macos/Runner/Info.plist
Swift-Parser                15       15  macos/Runner/MainFlutterWindow.swift
Apple-Format                18       18  macos/Runner/Release.entitlements
Apple-Format               858      858  macos/Runner.xcodeproj/project.pbxproj
Apple-Format                 8        8  macos/Runner.xcodeproj/project.xcworkspace/xcshareddata/IDEWorkspaceChecks.plist
XML                         99       99  macos/Runner.xcodeproj/xcshareddata/xcschemes/Runner.xcscheme
Apple-Format                19       19  macos/Runner.xcodeproj/xcuserdata/hhsw.xcuserdatad/xcschemes/xcschememanagement.plist
XML                         10       10  macos/Runner.xcworkspace/contents.xcworkspacedata
Apple-Format                 8        8  macos/Runner.xcworkspace/xcshareddata/IDEWorkspaceChecks.plist
Swift-Parser                12       12  macos/RunnerTests/RunnerTests.swift
Python-AST                   7        7  modal_apps/liveportrait_ws/app.py
Python-AST                 103      103  modal_bithuman_agent.py
Python-AST                 500      500  modal_bithuman_complete_agent.py
Python-AST                 236      236  modal_bithuman_elevenlabs.py
Python-AST                   8        8  modal_bithuman_serve.py
Python-AST                 410      410  modal_bithuman_worker_serve.py
Python-AST                 824      824  modal_dynamics.py
Python-AST                  66       66  modal_liveportrait_ws.py
Shell-Syntax                43       43  modal_setup.sh
Textkontrolle                7        7  orchestrator/.dockerignore
Textkontrolle               28       28  orchestrator/Dockerfile
JS-Syntax                   80       80  orchestrator/dist/eleven_adapter.js
JS-Syntax                  167      167  orchestrator/dist/http_wrapper.js
JS-Syntax                  146      146  orchestrator/dist/index.js
JS-Syntax                  153      153  orchestrator/dist/lipsync_handler.js
JS-Syntax                    1        1  orchestrator/dist/types.js
JS-Syntax                   46       46  orchestrator/dist/viseme_mapper.js
JS-Syntax                   21       21  orchestrator/ecosystem.config.js
Python-AST                  51       51  orchestrator/modal_app.py
JSON                      1599     1599  orchestrator/package-lock.json
JSON                        27       27  orchestrator/package.json
Python-AST                 616      616  orchestrator/py_asgi_app.py
TypeScript                 106      106  orchestrator/src/eleven_adapter.ts
TypeScript                 169      169  orchestrator/src/http_wrapper.ts
TypeScript                 174      174  orchestrator/src/index.ts
TypeScript                 155      155  orchestrator/src/lipsync_handler.ts
TypeScript                  19       19  orchestrator/src/speech_access.ts
TypeScript                  26       26  orchestrator/src/types.ts
TypeScript                  50       50  orchestrator/src/viseme_mapper.ts
Python-AST                 190      190  orchestrator/test_speech_isolation.py
JSON                        18       18  orchestrator/tsconfig.json
JSON                      2481     2481  package-lock.json
JSON                         8        8  package.json
Textkontrolle             1775     1775  pubspec.lock
Textkontrolle              176      176  pubspec.yaml
Textkontrolle                3        3  requirements.txt
Python-AST                 187      187  scrape_sunriza.py
Python-AST                  81       81  scripts/apple_firebase_config.py
Shell-Syntax                35       35  scripts/build_web_release.sh
Shell-Syntax                62       62  scripts/check_stack_versions.sh
Shell-Syntax                54       54  scripts/cloud_run_tune.sh
Shell-Syntax                37       37  scripts/cloud_run_tune_all.sh
JS-Syntax                   45       45  scripts/createIngress.mjs
Shell-Syntax                78       78  scripts/dev.sh
Shell-Syntax                42       42  scripts/dev_all_mac.sh
Python-AST                 116      116  scripts/dev_web.py
Python-AST                 122      122  scripts/finalize_web_release.py
Shell-Syntax                61       61  scripts/firebase_deploy_all.sh
JS-Syntax                  120      120  scripts/import_personas.js
Shell-Syntax                19       19  scripts/install_git_hooks.sh
Python-AST                 154      154  scripts/preview_web.py
Python-AST                  42       42  scripts/provision_provider_secret.py
Python-AST                 251      251  scripts/release_stripe.py
Shell-Syntax                54       54  scripts/set_tts_secrets.sh
Shell-Syntax                30       30  scripts/setup_ad_connection_storage.sh
Python-AST                  37       37  scripts/sync_lang_from_template.py
Python-AST                  82       82  scripts/test_release_stripe.py
Python-AST                 256      256  scripts/update_lang_translations.py
Shell-Syntax                20       20  start_avatar_service.sh
Shell-Syntax                33       33  start_bithuman_backend.sh
Regelprüfung               189      189  storage.rules
Dart-Analyzer              150      150  test/audio_cover_draft_test.dart
Dart-Analyzer              107      107  test/auth_password_reset_test.dart
Dart-Analyzer              189      189  test/avatar_bookmark_test.dart
Dart-Analyzer              147      147  test/avatar_bundle_editor_test.dart
Dart-Analyzer              266      266  test/avatar_chat_turn_test.dart
Dart-Analyzer              130      130  test/avatar_social_menu_test.dart
Dart-Analyzer               46       46  test/avatar_start_slot_browser_test.dart
Dart-Analyzer             1725     1725  test/avatar_swipe_test.dart
Python-AST                 241      241  test/backend_work_limits_test.py
Dart-Analyzer              100      100  test/chat_ad_banner_test.dart
Python-AST                 734      734  test/chat_turn_protocol_test.py
Dart-Analyzer              363      363  test/circles_view_test.dart
Dart-Analyzer              115      115  test/comment_names_test.dart
Dart-Analyzer              407      407  test/comment_panel_browser_test.dart
Dart-Analyzer              144      144  test/comment_writes_test.dart
Dart-Analyzer              121      121  test/credits_shop_view_test.dart
Dart-Analyzer               56       56  test/deferred_route_test.dart
Dart-Analyzer               92       92  test/entry_heart_writes_test.dart
Python-AST                 345      345  test/fastapi_memory_import_test.py
Dart-Analyzer              161      161  test/favorite_access_window_test.dart
Dart-Analyzer              162      162  test/favorite_swipe_route_browser_test.dart
Dart-Analyzer              263      263  test/feed_count_window_test.dart
Dart-Analyzer              328      328  test/feed_hero_lookahead_test.dart
Dart-Analyzer              308      308  test/gallery_media_upload_test.dart
Dart-Analyzer               79       79  test/gallery_session_browser_test.dart
Dart-Analyzer               52       52  test/ghost_avatar_share_browser_test.dart
JS-Syntax                  439      439  test/guest_chrome_reload.cjs
JS-Syntax                 1719     1719  test/guest_discovery_refresh.cjs
JS-Syntax                  133      133  test/guest_firefox_reload.cjs
JS-Syntax                 8041     8041  test/guest_share_return.cjs
JS-Syntax                 1581     1581  test/hero_media_range.cjs
Dart-Analyzer              637      637  test/hero_media_toggle_test.dart
JS-Syntax                   87       87  test/hero_sound.cjs
JS-Syntax                  114      114  test/home_comment_reload.cjs
JS-Syntax                   57       57  test/home_video_window.cjs
Dart-Analyzer               71       71  test/language_screen_test.dart
Dart-Analyzer               47       47  test/live_avatar_submission_test.dart
Python-AST                 227      227  test/live_worker_review_test.py
JS-Syntax                  724      724  test/media_access_rules_emulator.cjs
Dart-Analyzer              585      585  test/media_checkout_legacy_return_test.dart
JS-Syntax                  490      490  test/media_delete_emulator.cjs
Dart-Analyzer              227      227  test/media_gallery_actions_test.dart
JSON                        12       12  test/media_money_cases.json
Dart-Analyzer              112      112  test/media_money_test.dart
Dart-Analyzer              282      282  test/media_music_rights_test.dart
Dart-Analyzer              140      140  test/media_offer_preview_test.dart
Dart-Analyzer              466      466  test/media_price_editor_test.dart
Dart-Analyzer              110      110  test/media_price_source_test.dart
Dart-Analyzer              447      447  test/member_home_owner_pages_test.dart
Python-AST                 298      298  test/memory_import_test.py
Python-AST                 115      115  test/memory_operations_test.py
Python-AST                  97       97  test/memory_query_health_test.py
Python-AST                  97       97  test/modal_deployment_test.py
Dart-Analyzer              246      246  test/moment_archive_test.dart
Dart-Analyzer              202      202  test/moment_library_test.dart
Dart-Analyzer               76       76  test/moment_page_enrichment_test.dart
Python-AST                 134      134  test/native_firebase_config_test.py
Dart-Analyzer              471      471  test/owner_avatar_pager_test.dart
JS-Syntax                 1466     1466  test/owner_hero_reload.cjs
Dart-Analyzer              663      663  test/owner_start_session_test.dart
Dart-Analyzer             1222     1222  test/payment_methods_view_test.dart
Dart-Analyzer              130      130  test/playlist_audio_test.dart
Dart-Analyzer              724      724  test/playlist_state_test.dart
Dart-Analyzer              663      663  test/prepared_content_view_test.dart
Python-AST                 132      132  test/preview_web_test.py
Dart-Analyzer             1394     1394  test/private_feed_grant_handoff_test.dart
Dart-Analyzer              220      220  test/private_feed_preview_test.dart
JS-Syntax                 1570     1570  test/private_gallery_cache.cjs
JS-Syntax                  637      637  test/private_gallery_owner_authorization.cjs
JS-Syntax                 1190     1190  test/private_gallery_safari_transfer.cjs
Dart-Analyzer             2515     2515  test/private_home_entry_test.dart
JS-Syntax                  164      164  test/private_video_disk.cjs
Dart-Analyzer             1242     1242  test/profile_media_test.dart
Python-AST                  81       81  test/profile_video_browser_test.py
Dart-Analyzer             1000     1000  test/public_avatar_pages_test.dart
Dart-Analyzer             1639     1639  test/public_hero_video_handoff_browser_test.dart
Python-AST                 138      138  test/runtime_delivery_test.py
Dart-Analyzer               61       61  test/seller_disclosure_test.dart
Dart-Analyzer              113      113  test/seller_sale_fees_test.dart
Dart-Analyzer              680      680  test/storage_login_test.dart
Python-AST                 183      183  test/support/chat_topics_browser_check.py
Dart-Analyzer               93       93  test/support/comment_heart_emulator_app.dart
HTML-Parser                 26       26  test/support/fanclub_emulator.html
Dart-Analyzer              106      106  test/support/fanclub_emulator_app.dart
Python-AST                 331      331  test/support/feed_webkit_check.py
Dart-Analyzer              358      358  test/support/gallery_upload_restart_emulator_app.dart
JS-Syntax                  179      179  test/support/guest_directory.cjs
Python-AST                 191      191  test/support/guide_media_browser_check.py
JS-Syntax                   34       34  test/support/hero_loop_probe.cjs
Dart-Analyzer              452      452  test/support/media_gallery_actions_emulator_app.dart
Dart-Analyzer               62       62  test/support/owner_list_emulator_app.dart
Python-AST                 141      141  test/support/owner_list_web_start.py
Dart-Analyzer              230      230  test/support/playlist_cover_emulator_app.dart
Python-AST                 112      112  test/support/private_gallery_pixels.py
HTML-Parser                 18       18  test/support/profile_media_emulator.html
Dart-Analyzer              156      156  test/support/profile_media_emulator_app.dart
JS-Syntax                  730      730  test/support/safari_home_probe.js
Python-AST                  97       97  test/support/safari_home_probe.py
JS-Syntax                   21       21  test/support/safari_home_worker.js
Python-AST                 114      114  test/support/voice_choice_two_tabs.py
Dart-Analyzer             1778     1762  test/timeline_cart_test.dart
Dart-Analyzer               67       67  test/transaction_history_types_test.dart
Python-AST                  47       47  test/trim_video_proxy_test.py
Dart-Analyzer               71       71  test/voice_clone_consent_dialog_test.dart
Dart-Analyzer               63       63  test/widget_test.dart
Shell-Syntax               124      124  test_agent.sh
Python-AST                  73       73  tools/avatarize2d_cli.py
Python-AST                 109      109  tools/create_natural_driver.py
Python-AST                  80       80  tools/create_subtle_drive.py
Python-AST                  52       52  tools/download_debug_files.py
Python-AST                 193      193  tools/generate_idle_from_hero_video.py
Dart-Analyzer               51       51  tools/generate_legal_html.dart
Python-AST                  77       77  tools/generate_natural_idle.py
Python-AST                  19       19  tools/list_avatars.py
Dart-Analyzer               86       86  tools/upload_live_assets.dart
Python-AST                 117      117  tools/upload_live_avatar_assets.py
Shell-Syntax                39       39  update_secrets.sh
Shell-Syntax                37       37  upload_crashlytics.sh
Shell-Syntax                32       32  upload_crashlytics_latest.sh
Textkontrolle                6        6  web/.htaccess
JS-Syntax                 2223     2223  web/avatar-list-start.js
JS-Syntax                  444      444  web/avatar-playback-v1.js
JS-Syntax                   94       94  web/campaign-ad-connections.js
JS-Syntax                   67       67  web/campaign-ad-preview.js
CSS-Parser                 470      470  web/campaign-admin.css
JS-Syntax                  976      975  web/campaign-admin.js
JS-Syntax                   77       77  web/campaign-applications.js
JS-Syntax                  175      175  web/campaign-artist-search.js
JS-Syntax                  236      236  web/campaign-cart.js
JS-Syntax                   62       62  web/campaign-chat-ads.js
JS-Syntax                  158      158  web/campaign-checkout-page.js
JS-Syntax                   63       63  web/campaign-checkout-preview.js
CSS-Parser                  73       73  web/campaign-checkout.css
JS-Syntax                  169      169  web/campaign-checkout.js
JS-Syntax                  491      491  web/campaign-curation.js
JS-Syntax                  264      259  web/campaign-downloads.js
JS-Syntax                  109      109  web/campaign-draft-selection.js
CSS-Parser                 276      276  web/campaign-editions.css
JS-Syntax                   17       17  web/campaign-euro-price.js
JS-Syntax                   72       72  web/campaign-ghost.js
JSON                       139      139  web/campaign-i18n/ta.json
JS-Syntax                   40       40  web/campaign-invitation-view.js
JS-Syntax                  125      125  web/campaign-language.js
JS-Syntax                  144      144  web/campaign-look-editor.js
JS-Syntax                  145      145  web/campaign-look.js
JS-Syntax                  384      384  web/campaign-media-view.js
JS-Syntax                  125      125  web/campaign-music-licensing.js
JS-Syntax                  103      103  web/campaign-music-tariffs.js
JS-Syntax                   45       45  web/campaign-offer-cache.js
JS-Syntax                   38       38  web/campaign-owner-prices.js
JS-Syntax                   51       51  web/campaign-payment-documents.js
JS-Syntax                   55       55  web/campaign-purchase.js
CSS-Parser                 510      510  web/campaign-scene.css
JS-Syntax                  245      245  web/campaign-storefront.js
JS-Syntax                  314      314  web/campaign-templates.js
JS-Syntax                   59       59  web/campaign-theme-panel.js
JS-Syntax                   42       42  web/campaign-themes.js
CSS-Parser                   9        9  web/creator-advertising.css
JS-Syntax                  138      114  web/creator-advertising.js
JS-Syntax                   51       51  web/creator-draft-merge.js
CSS-Parser                  30       30  web/creator-landing.css
HTML-Parser                 61       61  web/creator-landing.html
JS-Syntax                  738      738  web/creator-landing.js
JS-Syntax                   66       66  web/creator-local-preview.js
JS-Syntax                  143      143  web/creator-timeline-ads.js
JS-Syntax                   78       78  web/details-reload-worker.js
JS-Vorlage                  29       29  web/flutter_bootstrap.js
HTML-Parser                  3        3  web/ghost-return.html
JS-Syntax                   30       30  web/ghost-return.js
JS-Syntax                 4645     4645  web/guest-discovery-start.js
JS-Syntax                 1099     1099  web/guest-discovery-worker.js
CSS-Parser                  45       45  web/guest-landing.css
JS-Syntax                  112      112  web/guest-landing.js
HTML-Parser                 59       59  web/guest-share.html
JS-Syntax                    1        1  web/hero-first-paint.js
JS-Syntax                  422      422  web/hero-media-start.js
JS-Syntax                 1058     1058  web/hero-media-worker.js
JS-Syntax                  124      124  web/hero-sound.js
JS-Syntax                  150      150  web/home-video.js
HTML-Parser                 26       26  web/impressum.html
HTML-Parser                 26       26  web/imprint.html
HTML-Parser               2001     2001  web/index.html
HTML-Parser                326      326  web/kampagnen-admin.html
HTML-Parser                 43       43  web/kasse.html
HTML-Parser                 75       75  web/landing.html
JSON                        35       35  web/manifest.json
HTML-Parser                 13       13  web/marketing.html
JS-Syntax                  201      201  web/owner-avatar-connection.js
JS-Syntax                  555      555  web/owner-avatar-worker.js
JS-Syntax                  602      602  web/owner-hero-start.js
HTML-Parser                 15       15  web/owner-menu.html
CSS-Parser                  96       96  web/owner-navigation.css
JS-Syntax                   63       63  web/owner-navigation.js
JS-Syntax                   24       24  web/owner-video-poster.js
HTML-Parser                 35       35  web/premium-checkout.html
HTML-Parser                 34       34  web/privacy.html
JS-Syntax                  367      367  web/private-chat-start.js
JS-Syntax                  162      162  web/private-chat-worker.js
JS-Syntax                  306      306  web/private-gallery-authorization.js
JS-Syntax                 1208     1208  web/private-gallery-cache.js
JS-Syntax                 1273     1273  web/private-gallery-start.js
JS-Syntax                   27       27  web/profile-heif.js
JS-Syntax                   55       55  web/profile-video-cut.js
JS-Syntax                  156      150  web/promotion-client.js
JS-Syntax                   28       28  web/promotion-entry.js
JS-Syntax                  431      406  web/promotion-page.js
CSS-Parser                   1        1  web/promotion.css
HTML-Parser                  1        1  web/promotion.html
JS-Syntax                    4        4  web/retire-flutter-worker.js
HTML-Parser                 60       60  web/stripe_success.html
JS-Syntax                   94       94  web/stt_recorder.js
HTML-Parser                 13       13  web/support.html
HTML-Parser                 71       71  web/terms.html
JS-Syntax                    1        1  web/vendor/heic-to-1.6.7/heic-to.js
HTML-Parser                 87       87  web/vertrag.html
JS-Syntax                  115      115  web/vertrag.js
Textkontrolle              108      108  windows/CMakeLists.txt
Textkontrolle              109      109  windows/flutter/CMakeLists.txt
Textkontrolle               59       59  windows/flutter/generated_plugin_registrant.cc
Textkontrolle               15       15  windows/flutter/generated_plugin_registrant.h
Textkontrolle               40       40  windows/flutter/generated_plugins.cmake
Textkontrolle               40       40  windows/runner/CMakeLists.txt
Textkontrolle              121      121  windows/runner/Runner.rc
Textkontrolle               71       71  windows/runner/flutter_window.cpp
Textkontrolle               33       33  windows/runner/flutter_window.h
Textkontrolle               43       43  windows/runner/main.cpp
Textkontrolle               16       16  windows/runner/resource.h
XML                         14       14  windows/runner/runner.exe.manifest
Textkontrolle               65       65  windows/runner/utils.cpp
Textkontrolle               19       19  windows/runner/utils.h
Textkontrolle              288      288  windows/runner/win32_window.cpp
Textkontrolle              102      102  windows/runner/win32_window.h
Textkontrolle                8        8  worker_clean/Procfile
Python-AST                 128      128  worker_clean/app.py
Textkontrolle               10       10  worker_clean/requirements.txt
~~~

## Deklarationen in functions/src

Die Liste enthält 721 Zeilen mit `export const`, `export function` oder `export async function` am Zeilenanfang. Sie umfasst auch Konstanten und mögliche Überladungen. Private Funktionen und Methoden wurden durch TypeScript geprüft. Für die erreichten Geschäftsvorgänge wurden ausgewählte Pfade bis zu ihren Lesern und Schreibern verfolgt.

~~~text
functions/src/accountErasure.ts:40:manageAccountErasure
functions/src/accountErasure.ts:67:onHauauAccountDeleted
functions/src/accountErasure.ts:194:retireProfileImage
functions/src/accountErasure.ts:220:reconcileProfileUploads
functions/src/accountErasure.ts:258:documentImportSeconds
functions/src/accountErasure.ts:259:runAccountDocumentImport
functions/src/accountErasure.ts:323:processAccountErasure
functions/src/adConnectionVerification.ts:107:verifyAdConnection
functions/src/adConnections.ts:87:getAutomaticRevision
functions/src/adConnections.ts:93:getAutomaticConnection
functions/src/adConnections.ts:94:getAutomaticConnection
functions/src/adConnections.ts:95:getAutomaticConnection
functions/src/adConnections.ts:96:getAutomaticConnection
functions/src/adConnections.ts:104:saveAdConnection
functions/src/adConnections.ts:144:manageAdConnections
functions/src/adPlatforms.ts:15:loadAdAccount
functions/src/adPlatforms.ts:59:readAd
functions/src/adPlatforms.ts:76:creativeVersion
functions/src/adPlatforms.ts:137:changeAdState
functions/src/adPlatforms.ts:142:adMetrics
functions/src/adProvisionTypes.ts:12:bookingChannels
functions/src/adProvisionTypes.ts:17:bookingProvider
functions/src/audioWaveform.ts:18:applyAudioThumbnail
functions/src/audioWaveform.ts:29:createAudioWaveform
functions/src/avatarAccess.ts:19:memberRef
functions/src/avatarAccess.ts:22:normalizeAvatarName
functions/src/avatarAccess.ts:25:privateNames
functions/src/avatarAccess.ts:36:assertCanParticipate
functions/src/avatarAccess.ts:51:assertAvatarViewer
functions/src/avatarAccess.ts:60:changeMemberBlock
functions/src/avatarAccess.ts:122:guestGalleryCandidate
functions/src/avatarAccess.ts:132:allowsPasswordlessAvatarAccess
functions/src/avatarAccess.ts:136:guestGalleryName
functions/src/avatarAccess.ts:192:privateSearch
functions/src/avatarAccess.ts:220:indexPrivateAvatarNames
functions/src/avatarAccess.ts:238:avatarAccess
functions/src/avatarBundleEditor.ts:45:getAvatarBundleEditor
functions/src/avatarBundleEditor.ts:117:setAvatarBundle
functions/src/avatarBundleLimits.ts:2:maxBundleFiles
functions/src/avatarBundleOffers.ts:13:bundleReceipt
functions/src/avatarBundleOffers.ts:16:readAvatarBundle
functions/src/avatarBundleOffers.ts:39:listAvatarBundles
functions/src/avatarChat.ts:20:removeChatMessageMemory
functions/src/avatarChat.ts:89:confirmChatSpeech
functions/src/avatarChat.ts:107:avatarChat
functions/src/avatarCommunity.ts:20:discussionScope
functions/src/avatarCommunity.ts:26:changeCommunity
functions/src/avatarCommunity.ts:121:avatarCommunity
functions/src/avatarDeletion.ts:138:checkLegacyAvatars
functions/src/avatarDeletion.ts:152:protectAccountPurchases
functions/src/avatarDeletion.ts:163:checkPendingOrders
functions/src/avatarDeletion.ts:171:assertDeletableAccount
functions/src/avatarDeletion.ts:189:prepareAccountDeletion
functions/src/avatarDeletion.ts:235:deleteOwnedAvatar
functions/src/avatarDeletion.ts:248:removeChatMemory
functions/src/avatarDeletion.ts:253:eraseOwnedAvatar
functions/src/avatarFavoriteMembers.ts:9:projectFavoriteMember
functions/src/avatarFavoriteMembers.ts:31:advanceFavoriteMembers
functions/src/avatarFavoriteMembers.ts:66:indexAvatarFavoriteMembers
functions/src/avatarHttpAccess.ts:5:verifiedToken
functions/src/avatarHttpAccess.ts:12:authorizedMaintenance
functions/src/avatarHttpAccess.ts:26:verifiedCaller
functions/src/avatarHttpAccess.ts:33:authorizeAvatar
functions/src/avatarMediaRevocation.ts:35:repairDownloadUrl
functions/src/avatarMediaRevocation.ts:154:stageRevocation
functions/src/avatarMediaRevocation.ts:190:finishRevocation
functions/src/avatarMediaRevocation.ts:222:resumeAvatarMediaRevocation
functions/src/avatarMemoryFiles.ts:15:importSettings
functions/src/avatarMemoryFiles.ts:36:fileChunks
functions/src/avatarMemoryFiles.ts:409:manageAvatarMemoryFiles
functions/src/avatarModeration.ts:21:finishReportDeletion
functions/src/avatarModeration.ts:31:legacyDigestMatches
functions/src/avatarModeration.ts:42:removeFanActivity
functions/src/avatarModeration.ts:52:moderateAvatar
functions/src/avatarModeration.ts:163:resolveReportedAuthor
functions/src/avatarProfileFacts.ts:1:avatarFavoriteTopics
functions/src/avatarProfileFacts.ts:4:avatarProfileFacts
functions/src/avatarProfileIndex.ts:7:syncAvatarProfileKnowledge
functions/src/avatarPublication.ts:7:isLiveAvatar
functions/src/avatarPublication.ts:16:privateChatDeadline
functions/src/avatarPublication.ts:23:privateChatDeadlines
functions/src/avatarTraining.ts:51:assertTrainingIdle
functions/src/avatarTraining.ts:61:clearTrainingContent
functions/src/avatarTraining.ts:74:removeOwnedClone
functions/src/avatarTraining.ts:119:retireAvatarVoices
functions/src/avatarTraining.ts:172:verifyLiveVoice
functions/src/avatarTraining.ts:197:removePrivateVoiceSample
functions/src/avatarTraining.ts:290:cleanupPrivateVoiceSample
functions/src/avatarTraining.ts:481:stalledDynamicsDispatch
functions/src/avatarTraining.ts:519:reconcileTraining
functions/src/avatarTraining.ts:531:generateAvatarTraining
functions/src/campaignAdBooking.ts:22:adJobs
functions/src/campaignAdBooking.ts:31:readCampaignClip
functions/src/campaignAdBooking.ts:74:provisionJournal
functions/src/campaignAdBooking.ts:102:verifyFunding
functions/src/campaignAdBooking.ts:254:continueBooking
functions/src/campaignAdBooking.ts:271:claimActivation
functions/src/campaignAdBooking.ts:283:activateChannel
functions/src/campaignAdBooking.ts:303:confirmSubmission
functions/src/campaignAdBooking.ts:315:stopIfWithdrawn
functions/src/campaignAdBooking.ts:331:reviewAutomaticBooking
functions/src/campaignAdBooking.ts:401:runAdJob
functions/src/campaignAdMedia.ts:50:renderAdVideo
functions/src/campaignAdMedia.ts:75:adAsset
functions/src/campaignAdMedia.ts:105:releaseAdAssets
functions/src/campaignApplications.ts:9:requestItem
functions/src/campaignApplications.ts:16:applyForCampaign
functions/src/campaignApplications.ts:31:openApplications
functions/src/campaignApplications.ts:40:inviteApplicants
functions/src/campaignApplications.ts:46:listApplications
functions/src/campaignApplications.ts:54:withdrawApplication
functions/src/campaignApplications.ts:64:participation
functions/src/campaignArtistIndex.ts:19:eligible
functions/src/campaignArtistIndex.ts:20:avatarRow
functions/src/campaignArtistIndex.ts:48:projectArtist
functions/src/campaignArtistIndex.ts:68:projectArtistMedium
functions/src/campaignArtistIndex.ts:83:projectArtistFavorites
functions/src/campaignArtistIndex.ts:167:advanceArtistIndex
functions/src/campaignArtistIndex.ts:187:startCampaignArtistIndex
functions/src/campaignArtistIndex.ts:206:artistPage
functions/src/campaignArtistIndex.ts:249:artistIndex
functions/src/campaignCart.ts:123:startCampaignCart
functions/src/campaignCart.ts:498:updateCartMusicRefund
functions/src/campaignCart.ts:529:settleCampaignCart
functions/src/campaignCart.ts:745:claimCart
functions/src/campaignCart.ts:781:reconcileBuyerCart
functions/src/campaignCart.ts:823:campaignMediaCheckout
functions/src/campaignCartAmounts.ts:2:splitCartAmount
functions/src/campaignCartAmounts.ts:13:euroProcessingCents
functions/src/campaignCartAmounts.ts:18:processingDescription
functions/src/campaignCartMediaTax.ts:15:bindCartTaxLines
functions/src/campaignCartMediaTax.ts:32:cartMusicQuotes
functions/src/campaignCatalog.ts:10:isPrincipalAddress
functions/src/campaignCatalog.ts:14:campaignRole
functions/src/campaignCatalog.ts:30:appointAdmin
functions/src/campaignCatalog.ts:40:clean
functions/src/campaignCatalog.ts:42:catalogPage
functions/src/campaignDelivery.ts:19:paidPromotion
functions/src/campaignDelivery.ts:108:deliver
functions/src/campaignDelivery.ts:185:campaignWithdrawal
functions/src/campaignDelivery.ts:217:processPromotionCampaigns
functions/src/campaignDelivery.ts:224:checkLateActivations
functions/src/campaignDelivery.ts:266:startCampaignAdBooking
functions/src/campaignDelivery.ts:270:retryCampaignAdBookings
functions/src/campaignDiscovery.ts:14:avatarSearch
functions/src/campaignDiscovery.ts:36:myAvatars
functions/src/campaignDiscovery.ts:42:avatarMedia
functions/src/campaignDiscovery.ts:62:availablePool
functions/src/campaignDiscovery.ts:73:savedMedia
functions/src/campaignDiscovery.ts:80:bookmark
functions/src/campaignDiscovery.ts:91:rankedOwners
functions/src/campaignDiscovery.ts:101:suggestCampaignCandidates
functions/src/campaignDownloads.ts:10:campaignFile
functions/src/campaignDownloads.ts:125:campaignMediaDownload
functions/src/campaignInvitationChanges.ts:13:notifyCampaignInvitationChange
functions/src/campaignInvitationChanges.ts:43:notifyCampaignConsentChange
functions/src/campaignInvoices.ts:9:documentExpansions
functions/src/campaignInvoices.ts:11:sessionDocument
functions/src/campaignInvoices.ts:34:invoiceOptions
functions/src/campaignInvoices.ts:52:prepareSellerInvoices
functions/src/campaignOffers.ts:13:campaigns
functions/src/campaignOffers.ts:14:stamp
functions/src/campaignOffers.ts:15:problem
functions/src/campaignOffers.ts:16:campaignRef
functions/src/campaignOffers.ts:52:design
functions/src/campaignOffers.ts:65:createOffer
functions/src/campaignOffers.ts:155:inviteMore
functions/src/campaignOffers.ts:182:currentItems
functions/src/campaignOffers.ts:203:isEditorialCampaign
functions/src/campaignOffers.ts:206:isLandingLive
functions/src/campaignOffers.ts:220:mayPreview
functions/src/campaignOffers.ts:228:campaignAccess
functions/src/campaignOffers.ts:237:summary
functions/src/campaignOffers.ts:244:ownerInvitation
functions/src/campaignOffers.ts:253:consent
functions/src/campaignPayments.ts:16:sponsors
functions/src/campaignPayments.ts:18:baseUrl
functions/src/campaignPayments.ts:20:sponsorOffer
functions/src/campaignPayments.ts:43:retireChatSponsors
functions/src/campaignPayments.ts:78:checkActiveSponsors
functions/src/campaignPayments.ts:97:promotionCheckout
functions/src/campaignPayments.ts:191:sponsorDetails
functions/src/campaignPayments.ts:207:confirmPromotionReturn
functions/src/campaignPayments.ts:222:refundPayment
functions/src/campaignPayments.ts:242:settlePromotion
functions/src/campaignPayments.ts:301:advanceCampaign
functions/src/campaignPayments.ts:334:expireOffer
functions/src/campaignPayments.ts:346:reconcilePromotionRefunds
functions/src/campaignPayments.ts:354:chatSponsor
functions/src/campaignPrices.ts:4:preparedAudioPrice
functions/src/campaignPrices.ts:11:defaultPrices
functions/src/campaignPrices.ts:24:discountCents
functions/src/campaignPrices.ts:34:validatePrices
functions/src/campaignPrices.ts:57:prices
functions/src/campaignPrices.ts:66:setPrices
functions/src/campaignSeats.ts:7:reservationDay
functions/src/campaignSeats.ts:8:campaignGenres
functions/src/campaignSeats.ts:13:initialSeat
functions/src/campaignSeats.ts:14:isRound
functions/src/campaignSeats.ts:15:seatsOf
functions/src/campaignSeats.ts:16:candidatesOf
functions/src/campaignSeats.ts:17:poolKey
functions/src/campaignSeats.ts:18:poolCollection
functions/src/campaignSeats.ts:19:seatError
functions/src/campaignSeats.ts:21:capacity
functions/src/campaignSeats.ts:25:randomPreset
functions/src/campaignSeats.ts:29:mySeat
functions/src/campaignSeats.ts:30:occupy
functions/src/campaignSeats.ts:37:validatePositions
functions/src/campaignSeats.ts:53:ownerQuote
functions/src/campaignSeats.ts:59:invitationMedia
functions/src/campaignSeats.ts:65:occupyPositions
functions/src/campaignSeats.ts:88:confirmedLineup
functions/src/campaignSeats.ts:112:writeSeats
functions/src/campaignSeats.ts:146:updatePoolChoice
functions/src/campaignTestCheckout.ts:12:campaignTestCheckout
functions/src/campaignTranslation.ts:9:isLandingLocale
functions/src/campaignTranslation.ts:12:translateLanding
functions/src/cardSetup.ts:5:startCardSetup
functions/src/centWallet.ts:7:walletAmount
functions/src/centWallet.ts:19:normalizeWallet
functions/src/centWallet.ts:31:walletChanges
functions/src/chatAdProvider.ts:28:reserveChatAd
functions/src/chatAdProvider.ts:61:reportDisplayedChatAd
functions/src/chatAds.ts:12:chatAdPlacement
functions/src/chatAds.ts:79:chatAdReport
functions/src/chatAds.ts:93:reconcileChatAdReport
functions/src/chatCapabilities.ts:1:liveVoiceChat
functions/src/chatTurn.ts:19:beginChatTurn
functions/src/circles.ts:183:fanPostAccess
functions/src/circles.ts:194:circleCreative
functions/src/circles.ts:204:checkedCircle
functions/src/circles.ts:210:chatMembership
functions/src/circles.ts:221:requireCircleChat
functions/src/circles.ts:313:circleAction
functions/src/circles.ts:363:ghostOffer
functions/src/commentNames.ts:7:commentName
functions/src/commentNames.ts:13:originalTarget
functions/src/commentNames.ts:21:resolveCommentNames
functions/src/config.ts:15:activeProjectId
functions/src/config.ts:24:loadConfig
functions/src/config.ts:44:getConfig
functions/src/creatorAdvertising.ts:10:matchesAdPage
functions/src/creatorAdvertising.ts:25:creatorAdStatus
functions/src/creatorAdvertising.ts:52:reserveCreatorAd
functions/src/creatorLandingPages.ts:63:creatorPages
functions/src/creatorLandingPages.ts:76:creatorMedia
functions/src/creatorLandingPages.ts:104:creatorDraft
functions/src/creatorLandingPages.ts:123:saveCreatorDraft
functions/src/creatorLandingPages.ts:152:publishCreator
functions/src/creatorLandingPages.ts:181:creatorPreviewTranslation
functions/src/creditGifts.ts:7:walletOperations
functions/src/creditGifts.ts:10:grantCreditGift
functions/src/creditPayout.ts:35:payConfirmedCredits
functions/src/creditSubscriptions.ts:78:manageCreditPlan
functions/src/creditSubscriptions.ts:132:settleCreditSubscriptionInvoice
functions/src/directChargeAccount.ts:4:isDirectChargeAccount
functions/src/directChargeAccount.ts:9:isDirectChargeProfile
functions/src/directChargeAccount.ts:14:sellerAccountStatus
functions/src/directChargeAccount.ts:24:sellerDashboardUrl
functions/src/directChargeAccount.ts:29:sellerDisconnectAction
functions/src/directChargeAccount.ts:33:disconnectConnectedAccount
functions/src/factReview.ts:42:listAvatarFacts
functions/src/factReview.ts:71:updateAvatarFact
functions/src/factReview.ts:114:syncReviewedFact
functions/src/fanVideos.ts:30:fanVideoSettings
functions/src/fanVideos.ts:142:fanVideoAction
functions/src/fanVideos.ts:202:expireFanVideos
functions/src/ghostAvatarShare.ts:11:ghostAvatarShare
functions/src/ghostCash.ts:44:checkExpiredGhostOrders
functions/src/ghostCash.ts:65:startGhostCash
functions/src/ghostCash.ts:128:settleGhostCash
functions/src/ghostCash.ts:213:ghostCashCheckout
functions/src/ghostLabels.ts:25:neutralName
functions/src/ghostLabels.ts:203:cashWhiteLabel
functions/src/ghostLabels.ts:213:redeemWhiteLabel
functions/src/ghostLabels.ts:253:revealGhostLabels
functions/src/ghostLabels.ts:283:ghostRelease
functions/src/ghostLabels.ts:284:ghostLabelAction
functions/src/ghostMedia.ts:28:stageGhostMedia
functions/src/ghostMedia.ts:78:ghostSampleUrl
functions/src/ghostWallet.ts:6:zeroGhostAmounts
functions/src/ghostWallet.ts:10:ghostWallet
functions/src/ghostWallet.ts:27:syncGhostWallet
functions/src/ghostWallet.ts:94:ghostCreditOverview
functions/src/ghostWallet.ts:102:prepareGhostEntry
functions/src/gravityChatAd.ts:21:gravityChatAd
functions/src/heroPoster.ts:9:heroPosters
functions/src/heroPoster.ts:48:privateHeroPoster
functions/src/heroUpload.ts:26:claimHeroQuotaNotice
functions/src/heroUpload.ts:59:convertHeroFile
functions/src/heroUpload.ts:89:finishPendingHero
functions/src/heroUpload.ts:197:finishHeroMp4
functions/src/imageThumbnail.ts:8:thumbnailUrl
functions/src/imageThumbnail.ts:13:thumbnailFile
functions/src/imageThumbnail.ts:30:imageThumbnail
functions/src/index.ts:112:generateLiveVideo
functions/src/index.ts:241:healthCheck
functions/src/index.ts:271:testTTS
functions/src/index.ts:348:tts
functions/src/index.ts:359:cleanStorageAndFixDocThumbs
functions/src/index.ts:383:cleanAllAvatarsNow
functions/src/index.ts:417:backfillThumbsAllAvatars
functions/src/index.ts:453:backfillAudioThumbsAllAvatars
functions/src/index.ts:474:backfillAudioWaveforms
functions/src/index.ts:570:onMediaObjectDelete
functions/src/index.ts:582:onMediaCreateSetAvatarImage
functions/src/index.ts:600:onMediaCreateSetAudioThumb
functions/src/index.ts:626:onMediaCreateSetImageThumb
functions/src/index.ts:670:onMediaCreateSetVideoThumb
functions/src/index.ts:682:onProfileVideoSourceChanged
functions/src/index.ts:693:onMediaCreateSetDocumentThumb
functions/src/index.ts:713:fixVideoAspectRatios
functions/src/index.ts:797:restoreAvatarCovers
functions/src/index.ts:824:llm
functions/src/index.ts:888:createTalkingHeadJob
functions/src/index.ts:930:talkingHeadStatus
functions/src/index.ts:948:talkingHeadCallback
functions/src/index.ts:985:processDocument
functions/src/index.ts:1027:generateAvatarResponse
functions/src/index.ts:1079:validateRAGSystem
functions/src/index.ts:1115:onMediaDeleteCleanup
functions/src/index.ts:1133:onMediaReplacementCleanup
functions/src/index.ts:1142:reconcileAbandonedGalleryUploads
functions/src/index.ts:1153:onGalleryUploadCancelled
functions/src/index.ts:1164:onMediaRevisionJobWrite
functions/src/index.ts:1173:onTimelineAssetDelete
functions/src/index.ts:1183:backfillOriginalFileNames
functions/src/index.ts:1231:backfillVideoDocuments
functions/src/index.ts:1275:generateMissingVideoThumbs
functions/src/instagram_thumb.ts:37:instagramThumb
functions/src/invoiceBasis.ts:9:company
functions/src/invoiceBasis.ts:20:invoiceBasis
functions/src/invoiceBasis.ts:52:invoiceXml
functions/src/invoiceGenerator.ts:200:ensurePurchaseInvoice
functions/src/invoiceGenerator.ts:259:prepareMediaPurchaseConfirmation
functions/src/invoiceGenerator.ts:274:ensureInvoiceFiles
functions/src/invoiceGenerator.ts:284:generateInvoice
functions/src/legalDeclarations.ts:15:declarationInput
functions/src/legalDeclarations.ts:32:declarationReceipt
functions/src/legalDeclarations.ts:50:submitLegalDeclaration
functions/src/legalDeclarations.ts:71:manageLegalDeclarations
functions/src/libraryDelivery.ts:7:libraryRef
functions/src/libraryDelivery.ts:9:libraryPage
functions/src/libraryDelivery.ts:10:savedLibraryOriginal
functions/src/libraryDelivery.ts:12:registerLibraryOriginal
functions/src/libraryDelivery.ts:46:preserveHistoricalCopies
functions/src/libraryDelivery.ts:75:libraryClaim
functions/src/libraryDelivery.ts:79:resolveLibraryFile
functions/src/linkedin_thumb.ts:9:linkedinThumb
functions/src/liveAvatarGeneration.ts:88:createPaidLiveAvatar
functions/src/liveAvatarGeneration.ts:135:getPaidLiveAvatarStatus
functions/src/liveAvatarGeneration.ts:178:reconcileLiveAvatarPayments
functions/src/liveAvatarGeneration.ts:257:releaseStalledLiveAvatarPayments
functions/src/liveSpeech.ts:12:speechRoom
functions/src/liveSpeech.ts:17:speechAudio
functions/src/liveSpeech.ts:29:speechAccess
functions/src/liveSpeech.ts:95:authorizeLiveSpeech
functions/src/marketWallet.ts:11:earnedBalance
functions/src/marketWallet.ts:17:debitWallet
functions/src/marketWallet.ts:28:postSellerFunds
functions/src/marketWallet.ts:49:refundServiceFunds
functions/src/marketWallet.ts:59:mediaMinimumFeeCents
functions/src/marketWallet.ts:62:mediaCommissionBps
functions/src/marketWallet.ts:63:mediaCommission
functions/src/marketWallet.ts:67:bookMediaSale
functions/src/marketWallet.ts:126:consentVersion
functions/src/marketWallet.ts:127:consentText
functions/src/marketWallet.ts:128:digitalConsent
functions/src/mediaBasketAmounts.ts:6:initialBasketProgress
functions/src/mediaBasketAmounts.ts:10:allocateBasketUnits
functions/src/mediaBasketAmounts.ts:27:basketGroupFees
functions/src/mediaCardAuthentication.ts:4:mediaCardOptions
functions/src/mediaCardAuthentication.ts:12:declinedMediaReason
functions/src/mediaCardAuthentication.ts:20:authenticateMediaCheckout
functions/src/mediaCartQuote.ts:14:makeCartPriceQuote
functions/src/mediaCheckout.ts:26:getMediaStripe
functions/src/mediaCheckout.ts:33:createMediaCheckoutSession
functions/src/mediaCheckout.ts:82:startMediaCheckout
functions/src/mediaCheckout.ts:168:cancelReservedCheckout
functions/src/mediaCheckout.ts:187:cancelMediaCheckout
functions/src/mediaCheckout.ts:195:mediaCheckoutWebhook
functions/src/mediaCheckout.ts:241:expireMediaCheckout
functions/src/mediaCheckout.ts:248:handleMediaPurchaseWebhook
functions/src/mediaCheckout.ts:440:copyMediaToMoments
functions/src/mediaCheckoutBasket.ts:99:checkoutBasket
functions/src/mediaCheckoutReservation.ts:25:orderRef
functions/src/mediaCheckoutReservation.ts:30:openBuyerCheckouts
functions/src/mediaCheckoutReservation.ts:42:checkExpiredBuyerCheckouts
functions/src/mediaCheckoutReservation.ts:81:withCartCheck
functions/src/mediaCheckoutReservation.ts:95:currentOrder
functions/src/mediaCheckoutReservation.ts:127:reserveOrder
functions/src/mediaCheckoutReservation.ts:145:prepareOrder
functions/src/mediaCheckoutReservation.ts:182:stripeSession
functions/src/mediaCheckoutReservation.ts:207:markExpired
functions/src/mediaCheckoutReservation.ts:239:closeOrder
functions/src/mediaCheckoutScope.ts:6:sellerCheckoutAccount
functions/src/mediaCheckoutScope.ts:12:assertSellerCanCharge
functions/src/mediaCheckoutScope.ts:18:checkoutScope
functions/src/mediaCheckoutScope.ts:24:matchesCheckoutScope
functions/src/mediaConnectSettlement.ts:20:connectTransferRef
functions/src/mediaConnectSettlement.ts:23:connectDestination
functions/src/mediaConnectSettlement.ts:28:assertTransferRecipient
functions/src/mediaConnectSettlement.ts:33:queueConnectSale
functions/src/mediaConnectSettlement.ts:160:processConnectSale
functions/src/mediaConnectSettlement.ts:213:settleMediaConnectSale
functions/src/mediaConnectSettlement.ts:219:retryMediaConnectSales
functions/src/mediaCreditStaging.ts:10:reserveCreditStage
functions/src/mediaCreditStaging.ts:16:requireCreditStage
functions/src/mediaCreditStaging.ts:23:cleanupExpiredCreditStage
functions/src/mediaCreditStaging.ts:28:onCreditMediaStageExpired
functions/src/mediaDeletion.ts:13:storageObjectPath
functions/src/mediaDeletion.ts:50:referencesDeletedMedia
functions/src/mediaDeletion.ts:150:releasePrivateRecording
functions/src/mediaDeletion.ts:489:cleanupMediaReplacement
functions/src/mediaDeletion.ts:526:reconcileMediaEdits
functions/src/mediaDeletion.ts:637:cleanupDeletedMedia
functions/src/mediaDeletion.ts:669:cleanupDeletedAsset
functions/src/mediaDeletion.ts:685:cleanupDeletedObject
functions/src/mediaDeletion.ts:707:cleanupRevisionJob
functions/src/mediaDeletion.ts:746:uploadSource
functions/src/mediaDeletion.ts:784:cleanupCancelledGalleryUpload
functions/src/mediaDeletion.ts:806:verifyPendingTrack
functions/src/mediaDeletion.ts:849:resolveAbandonedGalleryUpload
functions/src/mediaDeletion.ts:937:reconcileGalleryUploads
functions/src/mediaDirectAdjustments.ts:101:reconcilePaidBasketIfAdjusted
functions/src/mediaDirectAdjustments.ts:111:reconcileDirectCharge
functions/src/mediaDirectFees.ts:15:roundedSaleFees
functions/src/mediaDirectFees.ts:23:allocatedFeeBreakdown
functions/src/mediaDirectFees.ts:30:allocateCreditCartFees
functions/src/mediaDirectFees.ts:39:registerDirectFeeBasket
functions/src/mediaDirectFees.ts:66:reserveDirectFees
functions/src/mediaDirectFees.ts:113:releaseDirectFees
functions/src/mediaDirectFees.ts:118:consumeDirectFees
functions/src/mediaDirectFees.ts:133:refundApplicationFeeTo
functions/src/mediaDirectFees.ts:168:settleDirectFees
functions/src/mediaDirectFees.ts:219:foreignSaleFees
functions/src/mediaDuplicatePayment.ts:12:refundMusicCheckout
functions/src/mediaDuplicatePayment.ts:28:syncSignedMusicRefund
functions/src/mediaDuplicatePayment.ts:81:syncDuplicateRefund
functions/src/mediaDuplicatePayment.ts:91:refundDuplicate
functions/src/mediaFileRelease.ts:55:releaseMediaFiles
functions/src/mediaMaintenance.ts:10:mediaDocuments
functions/src/mediaMaintenance.ts:21:updateUnchanged
functions/src/mediaMaintenance.ts:29:avatarImageObject
functions/src/mediaMaintenance.ts:37:publishImageThumbnail
functions/src/mediaMaintenance.ts:64:restoreSelectedProfileCover
functions/src/mediaMaintenance.ts:102:needsVideoPoster
functions/src/mediaMaintenance.ts:112:attachVideoPoster
functions/src/mediaMaintenance.ts:122:repairOriginalName
functions/src/mediaMaintenance.ts:171:repairDocumentThumbs
functions/src/mediaMaintenance.ts:216:repairVideoDocuments
functions/src/mediaMoment.ts:19:purchasedMoment
functions/src/mediaMoment.ts:29:sourcePath
functions/src/mediaMoment.ts:36:creditSourcePath
functions/src/mediaMoment.ts:44:managedOriginal
functions/src/mediaMoment.ts:45:missingPaidOriginal
functions/src/mediaMoment.ts:83:stageCheckoutOriginal
functions/src/mediaMoment.ts:103:creditSourceMetadata
functions/src/mediaMoment.ts:113:releaseCheckoutFiles
functions/src/mediaMoment.ts:125:invoicePreviewPath
functions/src/mediaMoment.ts:133:recoverPurchasedCopy
functions/src/mediaMoment.ts:152:recoverRetiredLink
functions/src/mediaMoment.ts:181:copyPurchasedAsset
functions/src/mediaMusicLicense.ts:14:musicTariffSource
functions/src/mediaMusicLicense.ts:29:validatedMusicContract
functions/src/mediaMusicLicense.ts:50:isMusicLicenseSchema
functions/src/mediaMusicLicense.ts:51:needsMusicTariff
functions/src/mediaMusicLicense.ts:52:directSaleTerritories
functions/src/mediaMusicLicense.ts:57:checkDirectSaleCountry
functions/src/mediaMusicLicense.ts:60:isGemaReservation
functions/src/mediaMusicLicense.ts:83:permitsMusicSample
functions/src/mediaMusicLicense.ts:91:publicMusicOffer
functions/src/mediaMusicLicense.ts:109:quoteMusicLicense
functions/src/mediaMusicLicense.ts:175:musicTermsForCountry
functions/src/mediaMusicLicense.ts:191:maxMusicRoyaltyMicros
functions/src/mediaMusicLicense.ts:199:musicCheckoutOptions
functions/src/mediaMusicLicense.ts:204:musicProductOptions
functions/src/mediaMusicLicense.ts:205:musicPriceOptions
functions/src/mediaMusicLicense.ts:207:settleMusicLicense
functions/src/mediaMusicLicense.ts:212:settleMusicLicenseLine
functions/src/mediaMusicLicense.ts:238:musicQuoteFromTaxAmounts
functions/src/mediaMusicLicense.ts:251:roundMusicSale
functions/src/mediaMusicLicense.ts:258:allocateMusicReserve
functions/src/mediaMusicLicense.ts:268:bookMusicLicense
functions/src/mediaMusicLicense.ts:276:recordMusicDownload
functions/src/mediaMusicLicense.ts:290:adminMusicLicensing
functions/src/mediaMusicRights.ts:9:verifyGalleryTrack
functions/src/mediaMusicRights.ts:18:manageMediaMusicRights
functions/src/mediaOfferPreview.ts:28:previewSeconds
functions/src/mediaOfferPreview.ts:34:probe
functions/src/mediaOfferPreview.ts:56:circleMediaDuration
functions/src/mediaOfferPreview.ts:65:encode
functions/src/mediaOfferPreview.ts:280:preparedOfferPreview
functions/src/mediaOfferPreview.ts:284:getMediaOfferPreview
functions/src/mediaPlatformCartAdjustments.ts:13:platformCartAdjustment
functions/src/mediaPlatformCartAmounts.ts:8:checkSellerFeeCoverage
functions/src/mediaPlatformCartAmounts.ts:22:splitSellerAmount
functions/src/mediaPlatformCartAmounts.ts:36:sellerCartFees
functions/src/mediaPlatformCartAmounts.ts:64:nativeSellerPayouts
functions/src/mediaPricing.ts:6:mediaFolders
functions/src/mediaPricing.ts:9:releaseDetails
functions/src/mediaPricing.ts:19:hasSaleRights
functions/src/mediaPricing.ts:24:isBundleOnly
functions/src/mediaPricing.ts:28:requireSingleOffer
functions/src/mediaPricing.ts:33:currentMediaCurrency
functions/src/mediaPricing.ts:34:mediaCurrency
functions/src/mediaPricing.ts:51:mediaPrice
functions/src/mediaPricing.ts:66:validMediaId
functions/src/mediaPricing.ts:71:mediaKey
functions/src/mediaPricing.ts:77:identityUrl
functions/src/mediaPricing.ts:83:sourceVersion
functions/src/mediaPricing.ts:87:campaignSampleVersion
functions/src/mediaPricing.ts:91:offerPreviewVersion
functions/src/mediaPricing.ts:95:offerPreviewPath
functions/src/mediaPricing.ts:101:runMediaTransaction
functions/src/mediaPricing.ts:112:mediaCandidates
functions/src/mediaPricing.ts:124:readMediaOffer
functions/src/mediaPricing.ts:141:storedMediaOffer
functions/src/mediaPricing.ts:175:historicalMatch
functions/src/mediaPricing.ts:194:scopedReceipt
functions/src/mediaPricing.ts:203:legacyOwnership
functions/src/mediaPricing.ts:220:checkMediaQuote
functions/src/mediaPricing.ts:228:checkedCreditPrice
functions/src/mediaPricing.ts:239:stripeUnitAmount
functions/src/mediaPurchase.ts:21:purchaseMediaWithCredits
functions/src/mediaPurchase.ts:32:recordMomentDownload
functions/src/mediaPurchase.ts:252:buyMediaWithCredits
functions/src/mediaReferenceRates.ts:17:parseMediaRates
functions/src/mediaReferenceRates.ts:54:mediaReferenceRate
functions/src/mediaReferenceRates.ts:70:fxFeeBasis
functions/src/mediaSellerTax.ts:13:calculateCartMusicTax
functions/src/mediaSellerTax.ts:70:recordCartMusicTax
functions/src/mediaSellerTax.ts:89:refundedLineTax
functions/src/mediaSellerTax.ts:98:reverseCartMusicTax
functions/src/mediaSellerTax.ts:132:reconcileMediaSellerTaxRefund
functions/src/mediaSettlementAdjustments.ts:124:reconcilePackageRefund
functions/src/mediaSettlementAdjustments.ts:171:reconcileSaleEvent
functions/src/mediaTimeline.ts:15:hasTimelineAudioSource
functions/src/mediaTimeline.ts:20:separatePreviewUrl
functions/src/mediaTimeline.ts:31:timelineCoverImages
functions/src/mediaTimeline.ts:47:timelineScheduleActive
functions/src/mediaTimeline.ts:106:sellerReadyForSales
functions/src/mediaTimeline.ts:112:requireReadySeller
functions/src/mediaTimeline.ts:185:publishedItems
functions/src/mediaTimeline.ts:392:getMediaTimelineOffers
functions/src/memoryApi.ts:10:avatarMemoryInsert
functions/src/memorySourceVisibility.ts:5:memorySourceId
functions/src/memorySourceVisibility.ts:11:profileFile
functions/src/memorySourceVisibility.ts:16:reviewedFact
functions/src/memorySourceVisibility.ts:21:rawFileGuards
functions/src/memorySourceVisibility.ts:34:legacyFileMemory
functions/src/memorySourceVisibility.ts:40:visibleAvatarMemory
functions/src/metaCampaignProvision.ts:85:provisionMetaCampaign
functions/src/momentAvatarLabels.ts:6:momentAvatarLabel
functions/src/momentAvatarLabels.ts:16:getMomentAvatarLabels
functions/src/musicRightsDeclaration.ts:3:musicRightsSchema
functions/src/musicRightsDeclaration.ts:5:territoryCodes
functions/src/musicRightsDeclaration.ts:41:musicClaim
functions/src/musicRightsDeclaration.ts:86:currentMusicRights
functions/src/negotiatedTariffs.ts:7:downloadUsage
functions/src/negotiatedTariffs.ts:16:licenseDay
functions/src/negotiatedTariffs.ts:17:isLicenseDate
functions/src/negotiatedTariffs.ts:39:adminTariffs
functions/src/negotiatedTariffs.ts:72:negotiatedCountries
functions/src/negotiatedTariffs.ts:93:tariffAmounts
functions/src/ownerAvatarListIndex.ts:12:ownerListIndex
functions/src/ownerAvatarListIndex.ts:42:syncOwnerListRow
functions/src/ownerAvatarListIndex.ts:66:indexOwnerAvatarList
functions/src/ownerAvatarListIndex.ts:82:prepareOwnerAvatarList
functions/src/ownerStorage.ts:9:activeStorageSubscription
functions/src/ownerStorage.ts:12:ownerHasPremium
functions/src/ownerStorage.ts:15:galleryCapacity
functions/src/ownerStorage.ts:28:revokeOwnerStorageWrites
functions/src/ownerStorage.ts:120:storageUsage
functions/src/ownerStorage.ts:175:ownerObjectFinalized
functions/src/ownerStorage.ts:176:ownerObjectDeleted
functions/src/ownerStorage.ts:180:reserveHeroReplacement
functions/src/ownerStorage.ts:200:reserveOwnerStorage
functions/src/paymentMethods.ts:24:createSetupIntent
functions/src/paymentMethods.ts:43:createCardSetupCheckout
functions/src/paymentMethods.ts:54:getPaymentMethods
functions/src/paymentMethods.ts:85:deletePaymentMethod
functions/src/paymentMethods.ts:110:setDefaultPaymentMethod
functions/src/paymentMethods.ts:138:createPaymentIntentWithCard
functions/src/premiumGift.ts:5:billingUntil
functions/src/premiumGift.ts:9:premiumGiftUnits
functions/src/premiumGift.ts:13:premiumGiftFields
functions/src/premiumGift.ts:21:premiumGiftPeriod
functions/src/preparedAnswerIndex.ts:9:syncPreparedAnswer
functions/src/preparedAnswerIndex.ts:35:preparedChatContext
functions/src/preparedContent.ts:14:parseScope
functions/src/preparedContent.ts:21:scopeKey
functions/src/preparedContent.ts:22:preparedVoice
functions/src/preparedContent.ts:23:speechSettings
functions/src/preparedContent.ts:36:recordingRef
functions/src/preparedContent.ts:39:approvedRecordingRef
functions/src/preparedContent.ts:42:auditionRef
functions/src/preparedContent.ts:45:approvedRecording
functions/src/preparedContent.ts:54:readableScope
functions/src/preparedContent.ts:70:productQuestions
functions/src/preparedContent.ts:98:avatarPreparedContent
functions/src/promotions.ts:32:promotionAction
functions/src/providerMedia.ts:23:annotateAvatarImage
functions/src/providerMedia.ts:41:listAvatarVoices
functions/src/providerMedia.ts:50:transcribeAvatarAudio
functions/src/publicAvatarDirectory.ts:17:projectPublicAvatar
functions/src/publicAvatarDirectory.ts:50:releasedAvatarName
functions/src/publicAvatarDirectory.ts:62:projectChatPlayback
functions/src/publicAvatarDirectory.ts:187:searchPublicNames
functions/src/publicAvatarDirectory.ts:210:favoriteLabels
functions/src/publicAvatarDirectory.ts:248:getPublicAvatars
functions/src/publicAvatarDirectory.ts:408:notifyPublicAvatarChange
functions/src/purchaseConfirmation.ts:27:confirmedOrderAddress
functions/src/purchaseConfirmation.ts:31:purchaseContract
functions/src/purchaseConfirmation.ts:42:confirmationId
functions/src/purchaseConfirmation.ts:43:confirmedTerms
functions/src/purchaseConfirmation.ts:50:queueCartConfirmation
functions/src/purchaseConfirmation.ts:71:queueSingleConfirmation
functions/src/purchaseConfirmation.ts:80:queueTimelineBookingConfirmation
functions/src/purchaseConfirmation.ts:88:confirmationMessage
functions/src/purchaseConfirmation.ts:138:deliverConfirmation
functions/src/purchaseConfirmation.ts:199:sendPurchaseConfirmation
functions/src/purchaseConfirmation.ts:202:retryPurchaseConfirmations
functions/src/savedCardIntent.ts:7:savedCardIntent
functions/src/searchGrams.ts:1:overflowGram
functions/src/searchGrams.ts:3:searchGrams
functions/src/sellerDisclosure.ts:13:publicSeller
functions/src/sellerDisclosure.ts:32:quotedSeller
functions/src/sellerDisclosure.ts:38:setSellerDisclosure
functions/src/sellerFees.ts:5:sellerFeeVersion
functions/src/sellerFees.ts:6:legacySellerFeeVersion
functions/src/sellerFees.ts:8:hasNegotiatedFeeConsent
functions/src/sellerFees.ts:12:hasSellerFeeConsent
functions/src/sellerFees.ts:17:sellerFeeTextLocale
functions/src/sellerOnboarding.ts:13:appOrigin
functions/src/sellerOnboarding.ts:25:verifiedSellerEmail
functions/src/sellerOnboarding.ts:37:startSellerOnboarding
functions/src/sellerWithdrawal.ts:17:payoutTariff
functions/src/sellerWithdrawal.ts:20:setPayoutTariff
functions/src/sellerWithdrawal.ts:50:sellerWithdrawal
functions/src/serviceCredits.ts:8:liveAvatarCost
functions/src/serviceCredits.ts:10:generationRef
functions/src/serviceCredits.ts:17:ownedAvatar
functions/src/serviceCredits.ts:36:refundLiveAvatar
functions/src/serviceCredits.ts:62:normalizeCreditWallet
functions/src/serviceCredits.ts:70:spendServiceCredits
functions/src/shopCheckoutRecovery.ts:4:recoverShopCheckout
functions/src/storageSubscription.ts:11:storagePlans
functions/src/storageSubscription.ts:51:nextStorageYear
functions/src/storageSubscription.ts:58:storagePeriodChanges
functions/src/storageSubscription.ts:96:reconcileStorageEnd
functions/src/storageSubscription.ts:113:settleStorageYear
functions/src/storageSubscription.ts:132:settleStorageInvoice
functions/src/storageSubscription.ts:153:manageStorageSubscription
functions/src/storedVideoPreview.ts:7:storedVideoPreview
functions/src/storedVideoPreview.ts:27:videoStart
functions/src/stripeAccountOwner.ts:8:accountDeletionPending
functions/src/stripeAccountOwner.ts:16:activeAccountOwners
functions/src/stripeAccountOwner.ts:27:customerForUser
functions/src/stripeAccountOwner.ts:28:customerForUser
functions/src/stripeAccountOwner.ts:29:customerForUser
functions/src/stripeAccountOwner.ts:59:sellerAccountBinding
functions/src/stripeAccountOwner.ts:61:isHistoricalSellerAccount
functions/src/stripeAccountOwner.ts:67:stripeAccountBelongsTo
functions/src/stripeAccountOwner.ts:80:sellerUidForStripeAccount
functions/src/stripeAccountOwner.ts:89:ownedStripeAccount
functions/src/stripeAccountOwner.ts:97:requireCard
functions/src/stripeCheckout.ts:29:creditsShopQuote
functions/src/stripeCheckout.ts:39:settleCreditsShopSession
functions/src/stripeCheckout.ts:106:startCreditsPackage
functions/src/stripeCheckout.ts:177:checkCreditPackages
functions/src/stripeCheckout.ts:208:expireCreditsPackage
functions/src/stripeCheckout.ts:228:createCreditsCheckoutSession
functions/src/stripeCheckout.ts:236:manageCreditSubscription
functions/src/stripeCheckout.ts:244:confirmedCheckoutDetails
functions/src/stripeCheckout.ts:278:getCreditsCheckoutDetails
functions/src/stripeCheckout.ts:293:stripeWebhook
functions/src/stripeConnect.ts:13:handleConnectedPayment
functions/src/stripeConnect.ts:41:createConnectedAccount
functions/src/stripeConnect.ts:54:stripeConnectWebhook
functions/src/stripeConnect.ts:148:processCreditsPayment
functions/src/stripeConnect.ts:163:refreshSellerStatus
functions/src/stripeConnect.ts:195:disconnectSellerAccount
functions/src/stripeConnect.ts:274:requestSellerDisconnect
functions/src/stripeConnect.ts:325:createSellerDashboardLink
functions/src/stripeEnvironment.ts:6:stripeKey
functions/src/stripeEnvironment.ts:18:stripeModeMatches
functions/src/stripeEnvironment.ts:22:signingSecret
functions/src/stripeEnvironment.ts:33:projectStripeOrigin
functions/src/stripeEnvironment.ts:41:checkoutBelongsHere
functions/src/stripeEnvironment.ts:48:ownsStripeSession
functions/src/textToSpeech.ts:27:generateSpeech
functions/src/textToSpeech.ts:89:generateSSML
functions/src/textToSpeech.ts:103:validateTextLength
functions/src/tiktokCampaignProvision.ts:147:provisionTikTokCampaign
functions/src/tiktok_prefetch.ts:11:tiktokPrefetch
functions/src/timelineAds.ts:40:timelinePackagePrice
functions/src/timelineAds.ts:439:timelineAdAction
functions/src/timelineAds.ts:460:closeTimelineAds
functions/src/trackDuration.ts:10:maxSingleMs
functions/src/trackDuration.ts:13:trackTooLong
functions/src/trackDuration.ts:17:inspectTrackFile
functions/src/trackDuration.ts:58:inspectStoredTrack
functions/src/trimVideo.ts:67:trimVideo
functions/src/verifiedStillImage.ts:54:confirmedStillImageBytes
functions/src/verifiedStillImage.ts:68:isVerifiedStillImage
functions/src/vertexAI.ts:36:generateLipsyncVideo
functions/src/vertexAI.ts:204:validateVideoRequest
functions/src/videoPoster.ts:19:uploadVideoPoster
functions/src/videoPoster.ts:92:extractFrame
functions/src/videoPoster.ts:104:extractVideoFrameAtPosition
functions/src/videoPreviewJobs.ts:42:queueVideoPreview
functions/src/videoPreviewJobs.ts:50:queueReplacedVideoObject
functions/src/videoPreviewJobs.ts:74:generateVideoPreview
functions/src/videoPreviewJobs.ts:105:registerExistingVideos
functions/src/videoPreviewJobs.ts:126:backfillVideoPreviews
functions/src/weeklyMediaMaintenance.ts:22:scheduledStorageClean
functions/src/weeklyMediaMaintenance.ts:37:advanceWeeklyMediaMaintenance
functions/src/weeklyMediaMaintenance.ts:72:retryWeeklyMediaMaintenance
functions/src/x_thumb.ts:56:xThumb
~~~

## Warnungen des Dart-Analyzers

~~~text
lib/screens/avatar_chat_screen.dart:258  UNUSED_FIELD
lib/screens/avatar_chat_screen.dart:259  UNUSED_FIELD
lib/screens/avatar_chat_screen.dart:260  UNUSED_FIELD
lib/screens/avatar_chat_screen.dart:321  UNUSED_FIELD
lib/screens/avatar_chat_screen.dart:3615  UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4419  UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4452  UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4471  UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4481  UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4501  UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4544  UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4563  UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4573  UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4604  UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:5076  UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:5888  INVALID_USE_OF_PROTECTED_MEMBER
lib/screens/legal_page_screen.dart:27  UNUSED_ELEMENT
lib/screens/playlist_timeline_screen.dart:36  UNUSED_FIELD
lib/screens/playlist_timeline_screen.dart:2428  UNUSED_ELEMENT
lib/screens/playlist_timeline_screen.dart:2481  UNUSED_ELEMENT
lib/screens/playlist_timeline_screen.dart:2532  UNUSED_ELEMENT
lib/screens/playlist_timeline_screen.dart:2641  UNUSED_ELEMENT
lib/screens/transactions_screen.dart:798  UNUSED_ELEMENT
lib/screens/transactions_screen.dart:806  UNUSED_ELEMENT
lib/screens/transactions_screen.dart:842  UNUSED_ELEMENT
lib/services/lipsync/streaming_strategy.dart:16  EXPERIMENTAL_MEMBER_USE
lib/services/lipsync/streaming_strategy.dart:45  EXPERIMENTAL_MEMBER_USE
lib/services/lipsync/streaming_strategy.dart:48  EXPERIMENTAL_MEMBER_USE
lib/services/lipsync/streaming_strategy.dart:85  EXPERIMENTAL_MEMBER_USE
lib/widgets/avatar_overlay.dart:62  UNUSED_LOCAL_VARIABLE
lib/widgets/avatar_social/avatar_social_menu.dart:168  UNUSED_ELEMENT
lib/widgets/avatar_social/avatar_social_menu.dart:201  UNUSED_ELEMENT
lib/widgets/avatar_social/avatar_social_menu.dart:211  UNUSED_ELEMENT
lib/widgets/avatar_social/instagram.dart:32  UNUSED_ELEMENT
lib/widgets/avatar_social/instagram.dart:71  DEAD_CODE
lib/widgets/avatar_social/instagram.dart:71  DEAD_NULL_AWARE_EXPRESSION
lib/widgets/avatar_social/linkedin.dart:61  UNUSED_ELEMENT
lib/widgets/avatar_social/tiktok.dart:107  UNUSED_ELEMENT
lib/widgets/avatar_social/tiktok.dart:122  UNUSED_ELEMENT
lib/widgets/avatar_social/tiktok.dart:162  UNUSED_ELEMENT
lib/widgets/media/timeline_media_slider.dart:365  UNUSED_ELEMENT
test/support/media_gallery_actions_emulator_app.dart:72  UNNECESSARY_NON_NULL_ASSERTION
~~~
