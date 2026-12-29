# hauau · Fünf Korrekturen vom 26. Dezember 2026

## Aufgabenliste

- [x] Doppelzahlungen im Dialog, bei Rückkehr und nach Abbruch anhand des Belegs abschließen. Keine zweite Auslieferung.
- [x] Den bestätigten Galerie-Upload ohne zusätzliches Nachlesen abschließen. Die erste Bearbeitung an die gespeicherte Datei binden.
- [x] Bei Privatschaltung sowie beim Setzen und Ändern des Passworts die zugeordneten Firebase-Downloadtokens im eigenen Storage widerrufen. Zuordnung für Käufe und Rechte erhalten.
  - [ ] Unabhängig signierte Altlinks, externe Links und früher veröffentlichte, heute nicht mehr referenzierte Dateien lassen sich damit nicht pauschal sperren. Kein Eingriff in bestehende Datenbestände.
- [x] Die Kontolöschmarkierung auch bei geschützten Storage-Lesewegen berücksichtigen.
- [x] Beim Wiederöffnen der Galerie keine automatische Bildanalyse auslösen. Die bewusst gestartete Aktion bleibt verfügbar.

## Umfang

Die Häkchen betreffen die lokale Implementierung. Der Nutzer hat Lesen, Formatierung und statische Analyse freigegeben. Für diese Korrekturen gab es keine Tests, Browseraufrufe, Git-Befehle, Datenänderungen in Firebase oder Deployments. Frühere Wächterberichte beschreiben den Ausgangsstand. Der Lösungspartner hat die Abhängigkeiten der Medienlinks und der Versionsprüfung lesend geprüft.

## Änderungen und Gegenbeispiele

1. **Kartenzahlung.** Der Server bucht eine Doppelzahlung unter `media_purchase_duplicate`. Beim Warten auf einen regulären Kauf und eine Moment-Kopie konnte der Dialog deshalb offen bleiben. In `lib/services/media_purchase_service.dart` beendet auch dieser Beleg das Warten. Die Anzeige unterscheidet „Erstattet“, „Erstattung läuft“ und „Erstattung wird geprüft“. Dialog und Chat bestätigen die Rückkehr einmalig für dieselbe Sitzung. In `functions/src/mediaCheckout.ts` darf die interaktive Rückkehr den gespeicherten Doppelbeleg auch bei einer noch laufenden Erstattung nutzen. Der Webhook behält seine Wiederholungen. Bei der Zuordnung zählen Konto, Checkout-Sitzung und Stripe-Kontokontext.

2. **Galerie-Upload.** Die Veröffentlichung und das Entfernen des offenen Auftrags stehen in einer Transaktion. Ein nachträglicher Serverabruf konnte trotz bestätigter Transaktion scheitern. `gallery_upload_recovery.dart` erstellt das Ergebnis aus den zu speichernden Feldern und gibt es nach dem Commit zurück. Ein vorhandener gleichartiger Datensatz behält spätere Änderungen. Bis der Listener den Zeitstempel liefert, prüft `media_service.dart` bei der ersten Preisänderung zusätzlich die Rechteerklärung, den Eigentümer, die Datei und ihren Erstellungszeitpunkt.

3. **Medienfreigabe.** Allein das Verbergen des öffentlichen Profils ändert bereits ausgegebene Firebase-Downloadtokens nicht. `avatarAccess.ts` erfasst den Auftrag gemeinsam mit dem Berechtigungswechsel. `avatarMediaRevocation.ts` begrenzt ihn auf referenzierte Objekte des Avatars und zugeordnete ältere Uploads seines Eigentümers im aktuellen Projekt. Es verarbeitet Verweise auf Fotos, Hero-Video, Dynamik, Galeriemedien, Vorschauen und Cover. Die Galerie wird in Seiten zu 24 Dokumenten gelesen, einschließlich Medien, die früher in einer Timeline sichtbar gewesen sein können. Pro Änderung bleiben Dateipfad und Dateigeneration erhalten. Bedingte Metadatenänderungen verhindern ein Überschreiben anderer Versionen. Der Aufrufer wartet auf den Abschluss. Ein Firestore-Trigger kann unterbrochene Aufträge fortsetzen. Bis zum Abschluss ist eine erneute Veröffentlichung gesperrt. Eine laufende Generierung kann den Start des Wechsels verhindern. Bei großen Galerien sind zusätzliche Lese- und Schreibzugriffe sowie eine längere Wartezeit möglich.

   Der Lösungspartner identifizierte die Timeline als weiteren Leser und die direkten URL-Vergleiche als Gegenbeispiel. Ein geänderter Abruflink allein darf Musikrechte, Bundles, Beiträge und vorbereitete Käufe nicht entwerten. `mediaPricing.ts` berücksichtigt den ursprünglich verwendeten Link für die Versionsbildung, solange der aktuelle Link zur serverseitig gespeicherten Zuordnung passt. `firestore.rules` sperrt Änderungen dieser Zuordnung durch Clients. Käuferkopien bleiben außerhalb des Widerrufs. Für frühere Belege ohne eigene Kopie prüfen `mediaMoment.ts`, `libraryDelivery.ts` und `mediaPurchase.ts` die belegte Quelle und Generation oder das Dateialter vor einer Wiederherstellung.

   **Grenze des Widerrufs.** `mediaMaintenance.ts` erstellt für reparierte Profilbilder und Dokumentvorschauen künftig widerrufbare Links. Bereits ausgestellte unabhängige Storage-Signaturen können bis zu ihrem Ablauf gelten. Eine Änderung am Firebase-Token entzieht weder solche Signaturen noch fremde URLs oder bereits heruntergeladene Kopien. Für nicht mehr referenzierte Links fehlt ein vollständiges Ausgaberegister. Es wurden keine Dateien gelöscht, keine Schlüssel gesperrt und keine Bestandsmigration ausgeführt. Ob solche Altlinks tatsächlich existieren, ist offen. Der vorgesehene Gastzugriff bei leerem Passwort bleibt bestehen.

4. **Kontolöschung.** In Firestore verweigerte die Löschmarkierung den Zugriff bereits. `storage.rules` prüft sie nun auch bei Eigentümerzugriffen auf Uploads, Moments, Rechnungen und geschützte Profilbilder. Die bestehende Sperre für den alten Avatarpfad bleibt wegen der zwei verfügbaren Dokumentzugriffe erhalten. Die Rechnungsaufrufe, geschützten Downloads und die Auslieferung früherer Käufe berücksichtigen die Kontosperre ebenfalls. Öffentlich freigegebene Bilder bleiben öffentlich. Unabhängig signierte ältere URLs haben ihre eigene Gültigkeit.

5. **Bildanalyse.** `media_gallery_screen.dart` startet beim Öffnen weiterhin die Wiederaufnahme angefangener Uploads. Der automatische Aufruf der Analyse vorhandener Bilder wurde entfernt. „Tags aktualisieren“ und die Verarbeitung neu ausgewählter Dateien bleiben erhalten. Reale Anfragen und Kosten wurden nicht gemessen.

## HOME und Projektwissen

An HOME, Web-Start, ⌘R, Cache, Bildübergabe und Scrolllogik gab es keine Änderungen. Die geprüften Dateien `home_navigation_screen.dart`, `explore_avatar_card.dart`, `web/index.html`, `guest-discovery-start.js`, `hero-media-start.js`, `hero-media-worker.js` und `avatar-playback-v1.js` tragen weiterhin den Änderungsstand vom 23. Dezember. Die öffentliche Profilprojektion blieb unverändert. HOME nutzt die bestehende Belegschnittstelle des geänderten Kaufservices. Bei einem Berechtigungswechsel können sich gelieferte Medienlinks ändern. Für das tatsächliche Verhalten beim Neuladen gibt es in diesem Auftrag keine neue Sichtprüfung.

Die Erkenntnisse sind als Arbeitsbericht für spätere Codeprüfungen verfügbar. Die Anweisungen für den Lösungspartner verweisen auf die Projektberichte. Es wurde kein lokaler Trainingsweg für das Codex-Modell gefunden. Die Trainingsfunktionen für Avatar und Stimme haben einen anderen Zweck. Modellgewichte wurden nicht geändert.

## Statische Prüfung und offene Abnahme

- `dart format` auf den sechs geänderten Dart-Dateien. Die abschließende Analyse dieser Dateien mit `dart analyze` ergab 0 Fehler, 16 Warnungen in `avatar_chat_screen.dart` und 30 Hinweise. Der Analyzer endete mit Status 2. Die Warnungen betreffen ungenutzte Bestandteile und einen geschützten Aufruf außerhalb der bearbeiteten Kaufstelle.
- `functions/node_modules/.bin/tsc --noEmit -p functions/tsconfig.json` meldete bei der Zwischenauswertung einen fehlenden Beleg im Zweig für Neukäufe. Die Kennzeichnung als stets kopierender Neukauf trennt ihn von der Wiederherstellung. Der abschließende Durchlauf endete mit Status 0.
- Lokal wurden die geänderten Quellstellen und Regeln gelesen. Keine Emulatorprüfung der Regeln und keine Laufzeitabnahme. Dev und Prod wurden nicht aufgerufen. Alle Umgebungen verwenden die gemeinsame Implementierung und jeweils den konfigurierten Bucket.
- Offen bleiben unter anderem das Verhalten bei paralleler Kartenrückkehr, einer Unterbrechung unmittelbar nach dem Upload, alten und neuen Medienlinks nach dem Zugriffswechsel, Besitzer- und Besucherzugriff mit und ohne Passwort, dem Löschzeitfenster sowie dem erneuten Öffnen der nativen Galerie. Keine Aufnahme unter die abgenommenen Lösungswege.
