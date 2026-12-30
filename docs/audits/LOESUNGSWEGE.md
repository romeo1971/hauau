# hauau · Bestätigte Lösungswege

Diese Übersicht führt zu den wirksamen Schritten abgeschlossener Aufgaben. Jeder Verweis benennt das Problem, wiederverwendbare Bausteine, Einsatzgrenzen und die dokumentierte Abnahme. Für einen neuen Einsatz sind die Voraussetzungen am aktuellen Code zu prüfen.

## Aufnahme

Nach erfolgreicher Abnahme rekonstruiert der Lösungspartner den Weg gemeinsam mit dem Hauptagenten. Der Hauptagent ergänzt den Abschlussabschnitt im zugehörigen Prüfbericht und verlinkt ihn hier. Vorläufige Ergebnisse und Gegenbeispiele bleiben in den Arbeitsberichten. Neue Belege können den Geltungsbereich eines Eintrags einschränken oder ihn widerlegen.

## Abgenommene Aufgaben

### HOME bei blockierter Kopf- und Seitenleiste im Video · 30. Dezember 2026

Bei laufendem Video den tatsächlichen Klickempfänger prüfen. Wenn der Tonschalter die ganze Karte belegt, seine Flutter-Semantik abgrenzen und die Größe mit der sichtbaren Schaltfläche vergleichen. Anschließend die betroffenen Ziele und Rückwege mit aktivierter Barrierefreiheit prüfen. [Messwerte und lokale Abnahme](2026-12-11_avatar_waechter.md#home-klickflächen-am-30122026)

### Tarifauswahl ohne Zahlungsdialog · 30. Dezember 2026

Die drei Kacheln ändern nur die lokale Auswahl. Mit einem früheren offenen Checkout einsteigen, die Auswahl mehrfach wechseln und über das Menü zurückkehren. Die Karte muss wieder den aktuellen Tarif zeigen. Den Abbruch einer bestimmten Stripe-Sitzung und die Kündigung eines laufenden Abos getrennt prüfen. [Lokale Abnahme und Grenzen der Stripe-Simulation](2026-12-27_hauau_stripe.md#lokale-tarifauswahl-am-30122026)

### HOME bei abklingenden Scrollimpulsen · 23. Dezember 2026

Im angemeldeten Codex-Tab abklingende und getrennte Impulse über die Übergabe an Flutter hinweg sowie beide Richtungen prüfen. Die damalige Prüfung betraf den Nachlauf. Bei zufälliger Reihenfolge zählen die sichtbare Startkarte, die Erreichbarkeit aller freigegebenen Karten und der Rückweg in umgekehrter Reihenfolge. Eine bestimmte zweite Karte ist nicht vorgegeben. [Geprüfte Folgen und Grenzen](2026-12-18_hauau_nachpruefung.md#home-im-codex-tab-mit-abklingenden-scrollimpulsen)

### Öffentlicher Avatar nach einem Buildwechsel · 4. Dezember 2026

1. Auswahl, Medienmodus und Wiedergabezeit für Projekt, Ansicht und Anmeldung sichern. Für die Wiederverwendung des Clips zusätzlich Avatar, Veröffentlichung und Quelle abgleichen.
2. Den bereits spielenden Decoder in die interaktive Ansicht übernehmen. Die sichtbaren Bedienelemente jeweils erst an einen messbaren, freigegebenen Zielplatz übergeben. Ihre Anordnung bleibt auch bei fehlenden Aktionen erhalten.
3. Der Favoritenliste den bestätigten Datensatz oder die laufende Abfrage derselben Anmeldung weiterreichen. Den ersten Klick und die Bewegung zwischen zwei tatsächlich präsentierten Bildern überprüfen.

[Lokale Nutzerabnahme und Messwerte](2026-12-04_avatar_ok_refresh.md#was-den-bestätigten-refresh-trägt) für den angemeldeten öffentlichen Direktaufruf. Die Langzeitprüfung verwendete eine vorgestellte Uhr. Die damalige Bestätigung gilt ausschließlich für diesen Stand und die geprüfte Umgebung.

### Medienwahl aus Favoriten und Wischen zum Nachbarn · 10. Dezember 2026

1. Die gespeicherte Medienwahl des gewählten Avatars mit der aktuellen Sitzung und Freigabe abgleichen.
2. Beim Wischen das bereits berechtigte Medium bis zum dekodierten Zielfoto oder ersten Videobild erhalten. Bei Widerruf, Sitzungs- oder Versionswechsel die Berechtigung neu prüfen.
3. Nach einem Listen-Refresh die Auswahl öffnen, zum unmittelbaren Nachbarn und zurück wischen. Auswahl und sichtbares Original vergleichen.

[Lokale Nutzerabnahme](2026-12-08_hauau_fehler_und_pruefstand.md#vom-nutzer-bestätigter-stand-am-10-dezember-2026) für drei erreichbare Avatare. Das damals gemeldete Flackern der rechten Aktionen war ausgenommen. Beide historischen Nachweise lassen die heutige Safari-Prüfung und veröffentlichte Umgebungen offen.

Die frühere Safari-Einzelprüfung vom 14. Dezember ist wegen erneut beobachteter Ladelücken aus den bestätigten Wegen genommen. [Gegenproben und Grenzen](2026-12-14_hauau_safari_und_waechter.md#erneute-reklamation-am-15-dezember-2026) stehen im Arbeitsbericht.

### Erneutes Laden einer ausgewählten Home-Karte · 21. Dezember 2026

1. Austausch der alten Seite, Medienübergabe und erstes Bild der neuen Seite getrennt beobachten.
2. Bei privater Safari-Home die geparkte Datei bis zum Seitenwechsel erhalten. Die Freigabe neu prüfen. Den Abbruch und sofortiges Neuladen nach dem Moduswechsel mitprüfen.
3. Bei öffentlicher Home die Anzeige an bestätigte Auswahl und dekodiertes Medium binden. Neben dem separaten Vorschaubild auch das native Videoposter berücksichtigen.

[Lokaler Nachweis und Gegenproben](2026-12-18_hauau_nachpruefung.md#lokaler-nachweis-für-den-home-reload-am-21-dezember-2026) für wiederholtes Neuladen bei warmem Bestand in Safari und Codex. Keine Aussage zu kalten Starts oder veröffentlichten Umgebungen.

### Gewähltes Profilvideo-Vorschaubild beim Neuladen

Bei einem Wechsel von einem automatischen Bild zum gewählten Bild zuerst prüfen, ob alle Zeitstempel der bestätigten Medienliste den Weg durch den Sitzungsspeicher überstehen. Reiterwahl und Zugriff auf die Bilddaten getrennt behandeln. Für beide Kacheln zwischen ausstehender und fehlender Auswahl unterscheiden. Das erste sichtbare Bild vor und nach dem Start des Players mit einem Clip mit eingeblendeter Zeit vergleichen.

Um leere Videokacheln beim warmen Neuladen zu erkennen, die erste sichtbare Profilansicht aufnehmen. Ein Treffer für das JPEG im Browserspeicher sagt nichts über die Bildbereitschaft in Flutter aus. Beim direkten Aufruf mit bestätigtem Besitzer die Vorschau über GalleryVideoPoster.profile für beide Kacheln vorbereiten und die erste Darstellung zeitlich begrenzt daran koppeln.

[Lokaler Nachweis für die Profilbearbeitung](2026-12-18_hauau_nachpruefung.md#profilvideo-nach-dem-neuladen-am-22-dezember-2026) mit angemeldetem Besitzer, geänderter Auswahl und automatischer Vorschau.

### Kommentar und Mitglied getrennt moderieren

Bei einer abgelehnten Mitgliedersperre zuerst Besitzer- und Autoren-UID mit dem Originalbeleg abgleichen. Selbstsperren betreffen das Konto. Auch eigene Kommentare lassen sich [sperren, freigeben und endgültig löschen](2026-12-18_hauau_nachpruefung.md#eigene-kommentare-und-endgültige-löschung-am-22-dezember-2026). Beim Löschen die Meldung und ihre Meldevermerke entfernen. Mit zwei gleichnamigen Konten verschiedener UID die Kommentarfreigabe und beide Wege zur Mitgliedersperre jeweils nach Neuladen getrennt prüfen. Verlauf und tatsächliche Schreibberechtigung des zweiten Kontos abgleichen.

[Lokaler Nachweis der Moderationsaktionen](2026-12-18_hauau_nachpruefung.md#uid-abgleich-und-sperrprüfung-am-22-dezember-2026) mit Chrome und Firebase-Emulatoren.

Für den [Kommentarversand über die Oberfläche](2026-12-18_hauau_nachpruefung.md#kommentar-über-die-oberfläche-nach-der-mitgliedersperre-am-22-dezember-2026) dieselbe Anfrage vor und nach der Korrektur über den Functions-Emulator vergleichen. Bei fehlendem FieldValue am Firestore-Namensraum den direkten Import aus firebase-admin/firestore prüfen. Mit dem zweiten Konto vor, während und nach der Sperre unterschiedliche Texte senden. Nach jeder Antwort Belege und Zähler prüfen und die bestätigten Texte nach dem Neuladen mit der Ansicht des Besitzers vergleichen.

[Startmessung der Datenwelt nach Standby](2026-12-18_hauau_nachpruefung.md#datenwelt-nach-standby-am-23-dezember-2026) mit Abgleich von FlutterFire-Import und Preload, getrennter Messung von SDK, Konto und erstem Frame sowie isolierter Prüfung des abgelaufenen Tokens. Die nächtliche Einzelstörung ist noch nicht zugeordnet.

[Durchgehende Bildanzeige beim Datenwelt-Reload](2026-12-18_hauau_nachpruefung.md#durchgehende-bildanzeige-beim-datenwelt-reload-am-23-dezember-2026) mit getrennter Frist für die Übertragung, Freigabe durch den Editor und Verwerfen bei bestätigtem Zugriffsverlust. Bildbereiche während des gesamten Starts messen und den ersten erfolgreichen Klick gesondert prüfen.

[Reload nach Klick und Scrollen](2026-12-18_hauau_nachpruefung.md#datenwelt-nach-klick-und-scrollen-am-23-dezember-2026) mit Titelklick als Gegenprobe, Prüfung des tatsächlichen Editorzustands, Wiederherstellung des Scrollversatzes und Vergleich von Bildposition und Transferbytes. Die frühere Abnahme ohne Interaktion deckte diesen Fall nicht ab.

[Galerie und Profil im selben Tab](2026-12-18_hauau_nachpruefung.md#galerie-und-profil-im-selben-tab-am-23-dezember-2026) – Gespeicherte Testdaten altern lassen, beide Leser prüfen, nur die Altersgrenze der Vorschau entfernen, Anmeldewechsel und Bildrevision getrennt testen. Nur für dieselbe Sitzung mit unabhängiger Rechteprüfung.

[Galerie und Guide](2026-12-18_hauau_nachpruefung.md#galerie-und-guide-am-23-dezember-2026) – Startkarte und bestätigte Karte mit und ohne Guide vermessen. Für gespeicherte Vorschaubilder Alter in IndexedDB ändern, neu laden und Bytes, Abrufe, Quellenwechsel und Zugriffsverweigerung vergleichen.

[Kontomenü und Admin-Footer](2026-12-18_hauau_nachpruefung.md#kontomenü-und-admin-footer-am-27-dezember-2026) – Doppelten Link und JavaScript-Zugriff gemeinsam entfernen, Skriptversion erhöhen und den Wechsel über „Startseite“ bis zur Rückkehr aus „Meine Avatare“ prüfen.

[Leere Admin-Suche nach dem Neuladen](2026-12-18_hauau_nachpruefung.md#leere-admin-suche-nach-dem-neuladen-am-27-dezember-2026) – Beim erneuten Laden im selben Verlaufseintrag die leere Maske mit Kopf- und Fußzeile anzeigen. Frühe Eingabe erhalten, Aktionen erst nach Rollenprüfung zulassen. Positionen vor und nach Freigabe vergleichen, Entzug prüfen und Editorabrufe erst bei Bedarf starten.

[Landingpage, FAQ und Gastvorschau im lokalen Test](2026-12-18_hauau_nachpruefung.md#meine-landingpages-mit-angemeldetem-konto-am-28-dezember-2026) – Den eingebetteten Editor unter dem Flutter-Dialog sichtbar halten und Eingaben sperren. Reload und Rückweg mit vorhandenen Medien prüfen. Gastvorschauen mit echten Testdateien dekodieren, Abrufe pro Datei zählen und Entzug prüfen. Die lokale Prüfung ersetzt keinen Gastaufruf nach dem Dev-Deploy.

[Private FAQ in der lokalen Landingpage-Vorschau](2026-12-18_hauau_nachpruefung.md#private-faq-und-öffentliche-freigabe-am-28-dezember-2026) – Bei sichtbaren Fragen im Editor zuerst die Filter der Vorschau prüfen. Eigene Dateiantworten ohne öffentliche Freigabe im Original anzeigen. Vorhandenen Player beim Umschalten erhalten und eine nach der Bestätigung geänderte Fassung erneut prüfen lassen. Im Emulator Text und Audio als Gast nach Speichern und Veröffentlichen getrennt für aus → an → aus prüfen. Lokal im Codex-Browser bestätigt, Safari offen.

[Neuladen der Landingpage und des Editors](2026-12-18_hauau_nachpruefung.md#landingpage-und-editor-beim-erneuten-laden-am-28-dezember-2026) – Bei wiederholtem ⌘R die lokale Ansicht auch über einen Anfrageabbruch zwischen `beforeunload` und `pagehide` weitergeben. Bei Rechteentzug oder einer neuen Version sofort verwerfen. Nach dem zweiten Start Bildauswahl, Warenkorb, letzte Eingabe und Rückweg kontrollieren. Lokal im selben angemeldeten Tab geprüft. Die damalige Prüfung ließ den Farbverlauf vor der ersten Zeichnung offen. Zur Nachprüfung siehe unten.

[Querformat und Fußnavigation der Creator-Landingpage](2026-12-18_hauau_nachpruefung.md#querformat-und-fußnavigation-der-creator-landingpage-am-28-dezember-2026) – Bei abgeschnittenen Medien die nutzbare Höhe im Dialog messen, die Breite von Rahmen und Seite gemeinsam prüfen und die Navigation nur in der offenen Querformatvorschau auf bis zu 100 rem erweitern. Mit dem vorhandenen Warenkorb Kasse, Rückweg und Größenwechsel prüfen. Bei 1512 × 859 lokal mit einer offenen kurzen FAQ ohne Scrollen. Kleinere Fenster und längere Inhalte müssen bis zum letzten Link erreichbar bleiben. Nach dem Hinzufügen auch die sichtbare Artikelliste prüfen. Am Symbol schließen, weiteren Artikel hinzufügen, erneut laden und in die Testkasse und zurück wechseln.

[Tab-Symbol von hauau in Safari](2026-12-18_hauau_nachpruefung.md#tab-symbol-von-hauau-in-safari-am-28-dezember-2026) – Bei einem falschen Tab-Symbol die ausgelieferten Bilddaten, die frühen Linkangaben und die Standardadresse im jeweiligen Browser prüfen. Safari zeigte lokal das Hauau-Symbol. Die frühere Browserzuordnung blieb ungeklärt.

[Fotos beim Neuladen und Gastansicht](2026-12-18_hauau_nachpruefung.md#fotos-beim-neuladen-und-gastansicht-am-28-dezember-2026) – Bei einem Farbverlauf vor der Rückkehr zur offenen Vorschau den ersten sichtbaren Rahmen prüfen. Den gemeinsamen Dialog nach der Sitzungsprüfung aus dem Hauptdokument zeichnen. Bei fehlenden Fotos Abbruch und Rechteentzug unterscheiden, wirkliches Canvas-Format und Größen messen. Bei unscharfen Gastbildern auch die Servervariante prüfen. Den zweiten Reload samt Bildwahl, Preis, Warenkorb, Rechtslinks und Rückweg mit zwei getrennten Sitzungen belegen. Lokal mit Safari, Codex-Browser und Emulatoren geprüft. Der damalige Nachweis galt nur für unmittelbar aufeinanderfolgende Reloads.

[Gastfotos nach Seitenwechsel](2026-12-18_hauau_nachpruefung.md#gastfotos-nach-seitenwechsel-am-28-dezember-2026) – Im selben Tab die veröffentlichte Ansicht und ihre Fotos gemeinsam anhand von Identität, Veröffentlichung, Platz und Dateiversion wiederverwenden. Gastseite nach echter Pause, Reload auf einer anderen Seite und Rückkehr prüfen. Im Editor die Auswahl auch bei geschlossenem Dialog erhalten, Modulversionen abgleichen und den ersten sichtbaren Zustand beider Ansichten messen. Lokal mit Browser, Emulatoren und Lösungspartner geprüft. Ein neuer Tab benötigt den ersten Serverabruf.

[Kampagnenangebote in Safari und doppeltes Neuladen](2026-12-18_hauau_nachpruefung.md#kampagnenangebote-in-safari-und-doppeltes-neuladen-am-28-dezember-2026) – Bei schwarzem Inhalt hinter dem Flutter-Canvas den aktiven WebKit-Rahmen prüfen. Bei verlorenem Formular nur die aktive Liste in derselben Sitzung übergeben, bis zur zweiten Übergabe erhalten und die äußere Kartenhöhe am Scrollende vergleichen. Frühe Eingaben bewahren und Medien vor dem Absenden anhand der aktuellen Berechtigung und Version bestätigen. Lokal mit Safari, Codex-Browser und Emulatoren geprüft. Ausgenommen sind Einzelangebote, Zahlungs- und Gastaufrufe.
