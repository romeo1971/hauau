# Hauau – Umsetzung des Audits vom 25. November 2026

Grundlage ist der priorisierte Abschlussbericht zum lokalen Stand. Eine Aufgabe wird nach Implementierung und lokaler Prüfung abgehakt. Auslieferung und Produktionsbetrieb werden separat ausgewiesen.

## Fachliche Fehler

- [x] Credits für Voice-Cloning und Dynamics erst nach Validierung verbrauchen. Gratisversuch, wiederholte Aufträge, parallele Auslösung und Erstattung prüfen.
- [x] Angenommene Live-Avatar-Aufträge auf dem Server bis zur Fertigstellung oder Erstattung verfolgen, auch bei geschlossenem Client.
- [x] Persönliche Chatnachrichten vor automatischer Weitergabe an die Websuche schützen. Header und sensible Inhalte aus den betroffenen Logs entfernen. Manuelle Wartung serverseitig autorisieren.
- [x] Avatar-Gedächtnis nach Datei und Revision indizieren. Bisherige Version bei fehlerhaften Embeddings erhalten. Löschaufträge für alle beschriebenen Indizes bestätigen und Importfehler im Client korrekt anzeigen.
- [x] Chatnachrichten mit stabilen IDs genau einmal speichern. Wiederaufnahme und Fallback koordinieren, lokale Antworten und Highlights erhalten, Python-Faktenextraktion an die tatsächliche Nachrichten-ID binden.

## Performance und Doppelpflege

- [x] Unbenutzten 900-ms-Timer in den Avatar-Details entfernen.
- [x] Gespeicherte Videoposter plattformübergreifend zuerst laden, lokale Extraktion als Rückfall erhalten.
- [x] Öffentliche Teilstringsuche serverseitig paginieren und Sichtbarkeitswechsel berücksichtigen.
- [x] Moments und Transaktionen seitenweise laden, alte Kaufbelege berücksichtigen, sichtbare Avatarnamen gebündelt auflösen. Historische Stripe-Rücklinks führen auch bei gleichen Dateinamen zur tatsächlich gekauften Datei.
- [x] Social-Daten zwischen Explore-Bildwechseln und Menüöffnung wiederverwenden, Rechte- und Avatarwechsel berücksichtigen.
- [x] Identisches Chat-Embedding und Indexabfrage je Auftrag teilen, unabhängige Suchvorgänge parallelisieren.
- [x] Drei überlappende wöchentliche Wartungsläufe zusammenführen, Fortschritt sichern und fehlgeschlagene Einzelaufträge wiederholen.
- [x] Playlist-Audiosteuerung gemeinsam nutzen, Fortschritt lokal aktualisieren.
- [x] Memory-Direktimport und Worker an denselben bestätigten Schreib- und Wiederholungsvertrag binden.
- [x] Verwendete Intro-Assets explizit deklarieren.

## Lokale Abnahme

- [x] Mediencheckout-Rückkehrtest an den tatsächlichen Browser-Vertrag anpassen und Wiederkehr nach Abschluss testen.
- [x] TS7030 im separaten Memory-Dienst sowie fehlende Laufzeitpakete des Orchestrator-Images beheben.
- [x] Geänderte Flows, Dart-Formatierung und Analyzer, TypeScript, Python, Browser-JavaScript, Sprachdateien und betroffene Tests prüfen. Bestehende Diagnosen und Grenzen getrennt ausweisen. Bestehende Upload-Wiederaufnahme, Käuferbelege und Quellenberechtigungen erhalten.

## Zahlungsbereich zum Schluss

- [x] Monatsabo mit 100 Credits für 10 € und Jahresabo mit 1.200 Credits für 108 € je erfolgreicher Zahlung umsetzen und Abrechnung, Verlängerung und Kündigung prüfen.
- [x] Karte hinzufügen bis zur bestätigten Stripe-Karte führen, Fehler und Abbruch prüfen. Die gehostete Stripe-Eingabe nutzt einen dem Konto zugeordneten Kunden. Beim Zurückkehren lädt die App dessen bestätigte Karten erneut.

## Konkrete Auswirkungen

| Ablauf | Geänderter Aufwand oder beobachtetes Verhalten |
| --- | --- |
| App-Paket | Zwei unbenutzte Intro-Videos mit zusammen 30.011.746 Byte sind aus dem Web-Paket entfernt. Das verwendete Intro und sein Vorschaubild sind enthalten. |
| Chat und Memory | Persönliche und globale Suche teilen ein Embedding pro Chatnachricht. Für 20 neue Textstücke wurden im lokalen Anbietertest drei Embedding-Aufrufe und drei Schreibvorgänge gezählt. Nach einem Abbruch werden bereits bestätigte Gruppen übersprungen. |
| Listen und Medien | Eine Transaktionsseite liest bis zu elf Belege für zehn sichtbare Zeilen. Ein neuer Beleg am Anfang setzt ältere Seiten nicht zurück. Die Playlist hat einen aktiven Player. Nur sein Fortschrittsfeld aktualisiert sich während der Wiedergabe. |
| Wartung | Ein Wochenlauf bearbeitet Avatare seitenweise und sichert seine Position. Ein fehlgeschlagener Einzelauftrag lässt sich unabhängig wiederholen. |
| Zahlungen | Jede erfolgreiche Abo-Erstzahlung und Verlängerung erzeugt genau eine Gutschrift je Stripe-Rechnung. Kündigung wirkt zum Laufzeitende. Eigene Karten, Altbelege und offene Zahlungsvorgänge bleiben ihrem Konto zugeordnet. |

Für direkte Belastungen einer gespeicherten Karte verlangt `createPaymentIntentWithCard` jetzt eine stabile `requestId`. Die App verwendet für die Karteneinrichtung den gehosteten Setup-Checkout. Neue Einmalbestellungen werden auf den zugeordneten Stripe-Kunden begrenzt, auch wenn die ursprüngliche Antwort verloren geht. Früher angelegte offene Bestellungen ohne Kundenzuordnung können über ihren historischen Auftragsbezug wiedergefunden werden.

## Lokale Prüfergebnisse und Grenzen

Am 25. November 2026 bestanden **245 Tests**. Darunter sind 108 Flutter-Tests, 115 Node-Tests einschließlich Firebase-Emulatoren (105 allgemeine und 10 Memory-/Chat-Fälle) und 22 Python-Tests. In den Abschlussläufen wurde kein Test übersprungen. Alle 16 neu hinzugekommenen Sprachschlüssel sind in allen 37 Sprachdateien vorhanden.

Der Meta-Wächter nahm die beiden letzten Memory-Fälle nach der Korrektur erneut ab. Importieren, Löschen und identisches Neuimportieren führt wieder zu einem Suchtreffer. Scheitert die physische Löschung einer alten Profilrevision, hält Firestore die alte Revisions-ID und den Index für den nächsten Versuch fest. Im Paralleltest blieb die später veröffentlichte Revision erhalten. Dieser Nachweis gilt für neue Vorgänge. Ob vor der Änderung bereits Löschaufträge ohne Beleg verloren gingen, lässt sich aus dem damaligen Firestore-Stand allein nicht rekonstruieren.

Die elf Fachwächter und der Meta-Wächter haben den Quellstand in Arbeitsgruppen geprüft. Die App-Einstiege für Dev und Prod kompilieren jeweils als Web-Release. Im Flutter-Gesamtlauf bestanden alle 108 Tests, darunter Shop auf 375 Pixeln Breite, Kartenrückkehr mit Abbruch und Kontowechsel sowie Historie und Playlist. Die Analyse von `lib/` meldet 0 Fehler, 67 Warnungen und 113 Hinweise. Die drei TypeScript-Projekte kompilieren. Die beiden geänderten Web-JavaScript-Dateien bestehen die Syntaxprüfung, alle 37 Sprachdateien lassen sich lesen. Der gebaute Orchestrator-Container beantwortete ohne externes Netzwerk eine WebSocket-Stopanforderung.

Die Firebase-Tests nutzten lokale Auth-, Firestore- und Storage-Emulatoren. Reale Zahlungs- und KI-Anbieter waren simuliert. Produktionslatenzen sowie ein visueller Browser- und Gerätetest stehen außerhalb dieser lokalen Abnahme. Beim Docker-Build meldete npm für den bestehenden Abhängigkeitsstand sechs Sicherheitshinweise, davon einen kritischen. Eine Bewertung der betroffenen Bibliotheksversionen war kein Teil der Quellcodeüberarbeitung.

Bei einem angenommenen Live-Avatar-Auftrag mit verlorener Anbieterantwort sichert der Server die Erstattung der App-Credits ab. Ob beim Anbieter in diesem Fall ein eigener Auftrag weiterläuft, lässt sich ohne dessen Auftragsnummer oder Abgleichschnittstelle lokal nicht ermitteln.

Die Identitätsprüfung hielt drei weitere Altbefunde außerhalb der priorisierten Aufgaben fest. Sie betreffen unterschiedliche Regeln für die E-Mail-Verifikation, die Zuordnung älterer Galerie-Uploads nach Rechteentzug und reservierte öffentliche Slugs nach Avatar-Löschung. Die lokale Abnahme bezieht sich auf die oben angekreuzten Abläufe.

## Übergabe für Dev und anschließend Prod

Die Firebase-Ziele sind `hauau-dev` mit `lib/main.dart` und `hauau-prod` mit `lib/main_prod.dart`. Die Änderungen benötigen Functions, Firestore-Regeln und -Indizes sowie Web-Hosting. Vor Freigabe die Indexbereitschaft und das Ablösen der früheren Wochenjobs `scheduledBackfillThumbs` und `scheduledBackfillAudioThumbs` durch `scheduledStorageClean` prüfen.

Je Umgebung braucht der bestehende Stripe-Webhook `stripeWebhook` neben den Checkout-Ereignissen `checkout.session.completed`, `checkout.session.expired` und `checkout.session.async_payment_succeeded` auch `invoice.payment_succeeded`. Die Dev-Abnahme umfasst Erstzahlung, Verlängerung per Stripe-Testuhr, Kündigung und Karteneingabe im Stripe-Testmodus.

Für das Training und die Sprachausgabe gehören `modal deploy modal_dynamics.py` und `modal deploy orchestrator/modal_app.py` zur Veröffentlichung. Beide Firebase-Einstiege verwenden standardmäßig dieselben Modal-Endpunkte. Eine isolierte Dev-Abnahme setzt die tatsächlichen Dev-Endpunkte voraus, insbesondere `DYNAMICS_API_URL` auf der Function. Den Wechsel am gemeinsamen Ziel mit den Clients koordinieren, da die neue Dynamics-Schnittstelle den vom Server bestätigten Auftrag erfordert. Vorhandene umgebungsspezifische Flutter-Buildparameter beibehalten.

Die separaten Memory-/Orchestrator-Container und der optionale FastAPI-Dienst benötigen bei aktivem Einsatz ein Release am jeweils eingerichteten Ziel. Ihre tatsächlichen externen Zielnamen sind lokal unbelegt. Der früher im Quellcode enthaltene BitHuman-Schlüssel wurde entfernt. Der Betreiber muss diesen Schlüssel beim Anbieter rotieren.
