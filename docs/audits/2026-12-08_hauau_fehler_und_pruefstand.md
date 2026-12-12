# hauau · Fehler und lokaler Prüfstand vom 8. Dezember 2026

## Struppis Hero-Foto beim Neuladen

Das Foto in der rosa Tasche war früh sichtbar, doch das Fell um die Augen wirkte bis zur Übernahme durch Flutter pixelig. Der Webstart vergrößerte ein komprimiertes WebP mit höchstens 480 Pixeln Kantenlänge auf die gesamte Hero-Fläche. Die frühere Messung von 96 ms nach 10 Minuten und 38 Sekunden belegte das richtige Motiv, aber nur in dieser Vorschauauflösung. [Frühere Messung](2026-12-04_avatar_ok_refresh.md)

Beim angemeldeten Refresh liest der Webstart jetzt die Originaldatei des zuletzt gewählten Fotos über den Bildcache des Browsers. Die Startansicht und die interaktive Galerie können dieselben Bilddaten verwenden. Die Anzeige setzt den passenden Avatar, die Anmeldung und die bestätigte öffentliche Inhaltsversion voraus. Trifft eine alte Bildantwort nach einem Versionswechsel ein, wird sie verworfen. Kleine Porträts verwenden weiterhin ihre eigene Vorschaugröße. [Auswahl und Wiederverwendung des Fotos](../../web/guest-discovery-start.js) · [Regressionstest für verzögerte Antworten](../../test/guest_share_return.cjs)

Im angemeldeten lokalen Struppi-Feed meldete der Browser für einen warmen Refresh den ersten Bildaufbau und die Darstellung des Hero-Fotos nach jeweils **104 ms**. Die Quelldatei hatte **991 × 1763 Pixel**, die Anzeigefläche **860 × 1580 Geräte-Pixel**. Die Messung gilt für dieses Foto bei gefülltem Browsercache. Die Galerie enthält auch kleinere Originaldateien.

**Wiederholung nach echter Pause.** Ein zweiter angemeldeter Struppi-Tab blieb 10 Minuten und 2 Sekunden unbedient. Nach dem Refresh meldete der Browser den ersten Bildaufbau und die Darstellung des zuletzt gewählten Fotos bei **156 ms**. Die ausgewählte Bilddatei hatte **710 × 1263 Pixel** und wurde in 3 ms ausgelesen. In einer weiteren Wiederholung zeigten die Vollbildaufnahmen vor und nach dem Refresh dasselbe Motiv. Bei dieser anderen Aufnahme hatte bereits die Quelldatei nur 266 × 474 Pixel. Der Refresh behält deren native Auflösung bei.

## Meine Avatare und Favoriten

| Beobachtung | Ursache und aktueller Stand | Lokaler Nachweis |
|---|---|---|
| In „Meine Avatare“ erschien Struppi beim Wiederöffnen zunächst als Personensymbol. | Die frühere Korrektur speicherte das kleine Porträt je Karte im aktuellen Tab. Ein neuer Tab derselben Anmeldung hatte darauf keinen Zugriff. Die Webansicht liest die Miniatur nun auch aus dem dauerhaften Browserspeicher. Vorhandene Tab-Miniaturen werden beim Lesen übernommen. Der Schlüssel enthält Projekt, Konto, Anmeldung und einen Hash aus Avatar-ID und Bild-URL. Die Liste verwirft veraltete Schlüssel, wenn sich das Foto oder die Zuordnung ändert. Bei Abmeldung oder Kontowechsel werden die gespeicherten Miniaturen der vorherigen Anmeldung aufgeräumt. | Vor der Korrektur erschien die erste Karte im neu geöffneten angemeldeten Tab bei 1361 ms mit Platzhalter. Das Porträt war bei 2026 ms sichtbar. Der frühere Test im selben Tab hatte bei sechs Avataren auf zwei Seiten bereits null zusätzliche Bildabrufe beim Zurückkehren, Blättern und Refresh ergeben. [Bildquelle der Karte](../../web/avatar-list-start.js) · [Zuordnung und Invalidierung](../../lib/services/owner_start_session.dart) |
| „Embed-Link“ wechselte beim Laden von Grau zu Weiß. | Die Vorschau zeichnete die Beschriftung mit der allgemeinen Farbe für deaktivierte Schaltflächen. Jetzt legt der Stil des Embed-Buttons seine weiße Schrift auch für die Vorschau fest. Die Freigabe der Aktion und die Prüfung des Abos erfolgen wie bisher. | Der Browser meldete vor der Korrektur zuerst RGB 119/119/119 und danach 255/255/255. [Stil der Schaltfläche](../../web/index.html) · [Prüfung beim Antippen](../../lib/screens/avatar_list_screen.dart) |
| Bereits sichtbare Favoriten reagierten spät auf den ersten Tipp. Beim Blättern gingen geladene Profile verloren. | Der erste Klick kann einen sichtbaren Eintrag öffnen, während die Rollenprüfung läuft. Bestätigte öffentliche Profile derselben Anmeldung und Inhaltsversion bleiben über Seitenwechsel erhalten. | Im früheren lokalen Durchlauf mit zwölf Favoriten auf zwei Seiten entstanden beim Zurückblättern, Browser-Zurück und Refresh keine zusätzlichen Profilabrufe für die Liste. Ein Klick öffnete auch während einer um zehn Sekunden verzögerten Rollenprüfung den gewählten Avatar. [Favoritenliste](../../lib/screens/favorites_screen.dart) · [Sitzungstests](../../test/owner_start_session_test.dart) |

Die Porträts der eigenen Avatare haben keine minutenweise Ablauffrist. Die 48 Stunden im Feed betreffen den gespeicherten Wiedergabestand. Auch ein dauerhafter Browsercache kann vom Browser oder Nutzer geleert werden.

**Prüfung nach der Korrektur.** Zuerst übernahm ein bestehender Tab Struppis bisherige Miniatur. Anschließend öffnete ein neuer Tab derselben Anmeldung „Meine Avatare“ mit leerem Tab-Speicher. Bei der ersten sichtbaren Karte waren das gespeicherte Bild und die weiße Beschriftung „Embed-Link“ bereits da. Der neue Tab brauchte 1474 ms bis zur ersten Karte. Deren Bildquelle war vom ersten beobachteten Frame an eine lokale Daten-URL. Nach dem Öffnen von Struppi und Browser-Zurück erschien die vollständige Karte bei zwei Durchläufen nach 16 beziehungsweise 9 ms ab dem beobachteten Routenwechsel. Bei einem direkten Refresh war sie schon beim ersten erfassten Listenframe vollständig. Die Schriftfarbe blieb in allen Durchläufen RGB 255/255/255, auch beim noch deaktivierten Button.

### Privat, Öffentlich und Embed-Link

Beim früheren Schalter mit zwei nebeneinanderliegenden Wörtern änderte sich die Schriftfarbe während des Ladens. Die aktuelle Avatarkarte zeigt einen kompakten Button mit einem einzigen Wort. „Privat“ hat einen weißen Hintergrund und einen magenta-blauen Schriftverlauf. „Öffentlich“ erscheint hellgrün auf transparentem Grund. Beim Aufruf und beim Refresh im angemeldeten Browser zeigte Struppis Karte „Öffentlich“ in der kompakten Darstellung. Der lokale Browsertest prüft beide Farben, gleiche Breite, den sofortigen Wechsel in beide Richtungen, die Doppelklicksperre und die Rückkehr zum bestätigten Status bei einer simulierten Ablehnung. [Darstellung](../../web/index.html) · [Browsertest](../../functions/test/app_navigation_browser.test.cjs)

Der Schalter markiert die angetippte Auswahl im selben Klick. Während der Speicherung zeigt die Webansicht einen kleinen Fortschrittsindikator und sperrt weitere Klicks auf diesen Schalter. Die Besuchersicht richtet sich weiter nach dem bestätigten Serverstand. Im lokalen Firebase-Emulator war die neue Auswahl in beiden Richtungen schon im Klickereignis markiert. Einen von den Firestore-Regeln abgelehnten Wechsel nahm die Karte zurück und gab den Schalter wieder frei. [Klickbehandlung](../../web/avatar-list-start.js) · [Speicherung und Rücknahme](../../lib/screens/avatar_list_screen.dart)

Der Embed-Button hatte eine feste Chat-Adresse mit einem neu erzeugten Raum kopiert. Er kopiert jetzt den bestehenden direkten Avatar-Link der jeweiligen Umgebung. Der Premium-Hinweis nennt den Avatar und erscheint erst bei bestätigtem Abostatus. In der lokalen Vorschau wurde der Hinweis im angemeldeten Struppi-Tab geprüft. Mit einem Premium-Testkonto wurden die kopierten URLs für einen öffentlichen und einen privaten Avatar geprüft. In einem Iframe auf einem zweiten lokalen Port sah das Besucherkonto den öffentlichen Avatar direkt. Nach dem Wechsel auf privat führte derselbe Link zum Beitritt ohne Passwort. Beim passwortgeschützten Testavatar erschien zunächst das Passwortfeld und nach Eingabe des richtigen Testpassworts der Avatar. Der bestehende Emulator-Test prüfte zusätzlich die Ablehnung eines falschen Passworts und den Widerruf des Zugangs. [Avatar-Link](../../lib/services/ghost_avatar_share.dart) · [Privater Zugang](../../lib/screens/private_avatar_screen.dart) · [Emulatortest](../../functions/test/avatar_access_moderation.test.cjs)

## Weitere Korrekturen und ihre bisherigen Nachweise

**Mitglieder und Meldungen.** Die Besitzeransicht bietet beide Einstiege an. Die Mitgliederliste erfasst bestehende öffentliche Favoriten und unterscheidet sie von nachgewiesenen Passwortbeitritten. Beim Wechsel auf privat behielt der per Passwort beigetretene Testnutzer den Zugang. Der Nutzer mit ausschließlich öffentlichem Favoriten sah die Zugangsschranke. Der Firebase-Emulator lieferte 65 bestehende Favoriten über drei Seiten ohne Duplikate. Bei älteren Mitgliedschaften mit inzwischen geändertem Passwort kann die frühere Herkunft unbekannt sein. [Zugangslogik](../../functions/src/avatarAccess.ts) · [Emulatortest](../../functions/test/avatar_access_moderation.test.cjs)

**Aktualisieren und Abstände.** „Mitglieder“ und „Meldungen“ lassen sich über das Symbol oben rechts aktualisieren. Dabei bleiben vorhandene Einträge, Filter und Seite sichtbar. Die Mitgliederfilter haben beidseitig 16 px Abstand. Im lokalen Browser wurden 320 und 430 CSS-Pixel Breite, beide Einstiege und der Seitenwechsel geprüft. [Verwaltungsansicht](../../lib/screens/avatar_access_management.dart)

**White Label.** „Kostenlos verbreiten“ beschrieb den Erwerb falsch. Der Künstler bestätigt die Rechte für das Angebot über GHOST. Fans können berechtigte Titel mit Ghost Credits erwerben. Gibt der Künstler zusätzlich den Euro-Verkauf frei, verkauft und fakturiert die Cloudriza UG (haftungsbeschränkt) unter der Marke hauau zum Galeriepreis. Das Formular trennt die beiden Wege und ihre Rechtebestätigung mit eigenen Abständen. Beim geprüften Titel zeigte es 20,00 €. Beide Erwerbswege wurden im Emulator geprüft, der Euro-Kauf mit simuliertem Stripe-Checkout. [Einreichung](../../lib/screens/ghost_labels_screen.dart) · [Kauf- und Rechnungsprüfung](../../functions/test/ghost_labels.test.cjs)

**Circle-Posts.** Die Medienauswahl öffnet zuerst die Typen Foto, Video und Dokument. Nach der Auswahl lädt sie 20 passende Dateien pro Seite. Im lokalen Browser wurden 1000 Testdokumente über 50 Seiten durchgeblättert. Nach Auswahl des letzten Dokuments öffnete der Dialog wieder Seite 50. Ein Entwurf lässt sich vor der Rechtebestätigung speichern. Wer veröffentlicht, bestätigt die Verantwortung und die Rechte an den Inhalten einschließlich unterlegter Musik. Die Bestätigung gehört zur veröffentlichten Fassung. [Editor](../../lib/screens/circle_editor.dart) · [Veröffentlichungsprüfung](../../functions/src/circles.ts)

**Gast-Feed.** Eine Wartebedingung für Videos konnte den Fotomodus beim Refresh bis zu einer Sekunde aufhalten. Im korrigierten Gast-Feed kann das bestätigte Foto erscheinen, während Videodaten noch ausstehen. Auf einer frischen lokalen Gastadresse zeigte die erste Aufnahme das Foto 0,52 s nach dem ersten Klick und 0,58 s nach dem anschließenden Refresh. Im ursprünglichen Tab waren es beim ersten Refresh nach dem Buildwechsel 1,78 s, bei der Wiederholung 0,20 s. Auch der Rückweg zum laufenden Video wurde geprüft. Diese Aufnahmezeiten sind von den oben aufgeführten Browsermessungen des ersten Bildaufbaus zu unterscheiden. [Webstart](../../web/guest-discovery-start.js) · [Feed-Worker](../../web/guest-discovery-worker.js)

**Ungewollter Wechsel von Foto zu Video.** Beim schnellen zweiten Refresh konnte ein eingehängter, pausierter Videoplayer die gewählte Fotoansicht im gespeicherten Zustand überschreiben. Der Bildmodus gehört zur Auswahl des Nutzers für diesen Avatar. Im angemeldeten Struppi-Tab blieb er auch mit vorbereitetem Player beim zweiten Refresh aktiv. Der gezielte Test prüft den Vorgang sowohl auf der Startseite als auch im direkten Avatar-Feed. [Regressionstest](../../test/guest_share_return.cjs)

## Gesonderte Beobachtungen

Beim Google-Login blieb das Hauau-Formular sichtbar, während die Kontoauswahl in einem eigenen Tab öffnete. Der gemeldete kurze graue Moment im Google-Fenster wurde bei der Prüfung nicht erfasst.

Die schwarze Fläche **nach der Anmeldung im ausdrücklich gewählten Videomodus** ist ein eigenständiger, weiterhin offener Befund. Bei verzögertem ersten Videobild konnten Name und Bedienung bereits sichtbar sein, während der Medienbereich leer blieb. Der Ablauf wurde lokal nachgestellt. Die Verzögerung bei der ursprünglich gemeldeten Anmeldung ließ sich rückwirkend nicht messen. [Fehlerbericht mit Nachstellung](../../brain/incidents/2026-12-08_hero_video_nach_anmeldung.md)

## Früherer Stand der lokalen Vorschau

Lokale Webvorschau auf `127.0.0.1:8080`, Flutter-Release `220029978`. Der Hero-Webstart verwendet Skriptversion 48, die Avatarliste Version 41. Der JavaScript-Syntaxcheck und die Dart-Analyse der geänderten Listenansicht waren erfolgreich. Das Listenskript und die 36 Sprachkataloge samt Vorlage entsprechen in der lokalen Vorschau dem geprüften Quellstand. Die Veröffentlichung auf Dev und Prod steht aus.

Auf dem vorherigen lokalen Stand `2205858196` bestanden 31 JavaScript-Tests für Feed-Refresh, Rückkehr und Medienabrufe sowie 25 Flutter-Tests für den Sitzungsspeicher und den Medienwechsel. Die damalige Dart-Analyse der geänderten Web-Hilfsdatei meldete fünf Hinweise an anderen Stellen. Die übrigen Tagesergebnisse stammen aus den jeweiligen oben beschriebenen Prüfungen. [JavaScript-Tests](../../test/guest_share_return.cjs) · [Sitzungstests](../../test/owner_start_session_test.dart) · [Medienwechsel](../../test/hero_media_toggle_test.dart)

## Späterer Befund im privaten Besitzer-Feed

Die frühere Messung von 156 ms betraf den öffentlichen Feed. Die Aufnahmen von 19:13 zeigen einen anderen Einstieg. Beim Neuladen von `#/feed/<id>?view=owner` verlor die Besitzeransicht die Avatarkarte aus „Meine Avatare“. Während sie erneut die Besitzbestätigung abwartete, zeigte Flutter einen grauen Bildschirm mit Spinner. Beim anschließenden Dekodieren des Bildes erschien das Personensymbol. Ein bereits im Browser gespeichertes Foto konnte diese beiden Wartezustände allein nicht verhindern.

Beim Refresh übernimmt der neue Seitenaufruf die laufende Besitzprüfung desselben Tabs. Der Browser zeigt die Originaldatei des zuletzt dargestellten Fotos, sobald Konto, Avatar, Bildmodus und Fotofreigabe bestätigt sind. Das Bild bleibt bis zur Übergabe an Flutter sichtbar. Bei einem normalen Seitenwechsel endet die Verbindung. Die fünf Sekunden im Code gelten für den Wechsel vom alten zum neuen Dokument beim Neuladen. Die Zeit, in der der Nutzer den geöffneten Tab ruhen lässt, läuft davon unabhängig. [Besitzer-Feed](../../lib/services/avatar_service.dart) · [Webstart](../../web/owner-hero-start.js) · [Berechtigungsprüfung](../../web/owner-avatar-worker.js)

Im angemeldeten Struppi-Tab meldete der Browser beim ersten Lösungsversuch noch 1173 ms bis zum Foto. Nach der Korrektur waren es bei zwei warmen Aufrufen 36 und 107 ms. Nach **10 Minuten und 11 Sekunden ohne Bedienung** lagen Besitz- und Modusbestätigung bei 39 ms und das dekodierte Original bei **60 ms**. Die erste Bildschirmaufnahme nach dem Refresh entstand nach 224 ms. Sie und die drei folgenden zeigten das gleiche Foto in der rosa Tasche wie vor dem Refresh. Der weiße Rand neben dem Foto war in diesem Zwischenstand noch sichtbar.

Der lokale Build `2465652319` zeichnet den Farbverlauf direkt auf der Bildfläche. Beim warmen Refresh war das Original nach 124 ms bereit. Die erste Aufnahme nach 214 ms zeigte dasselbe Foto bereits mit dem Farbverlauf. Der neue Build koppelt die laufende Besitzprüfung an die Version des Firebase-SDKs und den tatsächlichen Inhalt des Workers. Damit kann ein reiner App-Buildwechsel dieselbe gültige Verbindung übernehmen. Eine geänderte Worker-Datei startet eine neue Prüfung. [Build-Bindung](../../scripts/finalize_web_release.py) · [Regressionstests](../../test/owner_hero_reload.cjs)

**Frühere Messung des Hero-Fotos im ursprünglich gemeldeten Struppi-Tab.** Der Tab blieb 616,8 Sekunden ohne Bedienung. Während der Pause wechselte die lokale Vorschau von Build `2465652319` auf `2296459830`. Nach dem Refresh bestätigte der Browser Besitz und Bildmodus bei 36 ms und meldete das Originalfoto bei **59 ms** als bereit. Die erste Bildschirmaufnahme bei **156 ms** zeigte dasselbe Struppi-Foto wie unmittelbar vor dem Refresh. In den ausgewerteten Aufnahmen bis 1890 ms blieb das Foto sichtbar, auch als die Bedienelemente erschienen. Es gab in diesen Aufnahmen weder einen grauen Spinner noch das Personensymbol oder eine verkleinerte Vorschau.

### Geprüfte Ansichten und Konten

„Besucherlink“ bezeichnet `#/feed/<id>`, „Besitzerlink“ denselben Pfad mit `?view=owner`. Die Tabelle enthält Beobachtungen aus dem lokalen Browser. Struppis private Besitzeransicht lief im bestehenden angemeldeten Tab. Für öffentliche Avatare, fremde Konten und Schreibvorgänge kamen isolierte Testdaten zum Einsatz.

| Sichtbarkeit | Konto | Besucherlink | Besitzerlink |
|---|---|---|---|
| Öffentlich | Eigentümer | Öffentliches Avatarbild sichtbar | Öffentliches Avatarbild sichtbar |
| Öffentlich | Fremdes Konto | Öffentliches Avatarbild sichtbar | Öffentliche Besucheransicht sichtbar |
| Öffentlich | Abgemeldet | Öffentliches Avatarbild sichtbar | Öffentliche Besucheransicht sichtbar |
| Privat | Eigentümer | Privater Avatar für den Eigentümer geöffnet | Struppis Originalfoto beim Refresh sowie Testvideo im Emulator geprüft |
| Privat mit Passwort | Fremdes Konto ohne Beitritt | Passwortabfrage | Passwortabfrage |
| Privat | Abgemeldet | Aufforderung zur Anmeldung, kein privates Foto | Aufforderung zur Anmeldung, kein privates Foto |

Beim öffentlichen Testavatar ließ sich als Gast vom laufenden Kerzenvideo zum Foto und zurück wechseln. Beim privaten Testavatar spielte dasselbe Video im Besitzerkonto. Nach dem Wechsel zum Foto und einem Refresh blieb der Bildmodus aktiv. Ein Tipp auf das Videosymbol setzte wieder das Kerzenvideo in Gang. Der gesonderte Befund zum ersten Videobild nach der Anmeldung bleibt offen. Die verbindliche Projektregel nennt beide Ansichten, beide Anmeldestatus und die positiven und gesperrten Zugänge. [Projektregel](../../AGENTS.md)

In einem zweiten angemeldeten Tab öffnete ein Klick auf Struppis Kartenfoto in „Meine Avatare“ den privaten Besitzer-Feed. Browser-Zurück zeigte die Karte mit dem gespeicherten Porträt, „Privat“ und „Embed-Link“. Beim erneuten Öffnen war Struppis Hero-Foto in der ersten Aufnahme sichtbar.

## Mitgliederfilter und Passwortdialog

Bei öffentlichen Avataren sitzt das kleine Dropdown rechts neben dem Statusfilter. Im Browser zeigte „Alle Mitglieder“ alle drei Testeinträge. „Private Mitglieder“ zeigte ausschließlich den nachgewiesenen Passwortbeitritt. „Öffentliche Mitglieder“ zeigte den Beitritt ohne Passwort und den öffentlichen Favoriten.

Bei privaten Avataren öffnet das Schlüsselsymbol sofort den Dialog. Vorher wartete bereits das Öffnen auf die Antwort zu den Passworteinstellungen. Jetzt darf der Nutzer tippen oder abbrechen, während die App die aktuelle Version für das Speichern lädt. Im angemeldeten Struppi-Tab war das Eingabefeld 201 ms nach dem Klick fokussiert. Im Emulator war es nach 186 ms bedienbar, obwohl die Antwort künstlich um zehn Sekunden verzögert war. Abbrechen im echten Tab und Speichern im Testkonto führten zurück zur Mitgliederliste. „Abbrechen“ erscheint als hellgrauer Text und „Speichern“ als weiße Kapsel mit Schriftverlauf. [Mitgliederverwaltung](../../lib/screens/avatar_access_management.dart)

## Laufzeit und automatische Prüfungen

49 JavaScript-Tests für Besitzerverbindung, Medienstart, Bereichsabrufe, Kontowechsel und verspätete Bildantworten sowie 25 Flutter-Tests für Sitzung und Medienwechsel bestanden. Die neue Startansicht wurde im Codex-Browser mit SharedWorker geprüft. Browser ohne SharedWorker verwenden beim privaten Besitzerlink die reguläre Flutter-Ansicht. Für deren erste Bilddarstellung liegt keine Zeitmessung vor. [Besitzertests](../../test/owner_hero_reload.cjs) · [Medienwechsel](../../test/hero_media_toggle_test.dart)

Die Mitgliederverwaltung und der lokale Testeinstieg waren ohne Dart-Analysebefund. Die Analyse aller sechs betroffenen Dart-Dateien ergab neun Warnungen und 45 Hinweise, darunter unbenutzte Methoden im Explore-Screen. Beide Web-Einstiege wurden lokal mit ihrer jeweiligen Projektkonfiguration kompiliert. Die lokale Vorschau verwendet die Dev-Konfiguration. Der Produktionsbuild wurde ausschließlich lokal auf die richtige Projektbindung und den eingebetteten Startcode geprüft. Veröffentlichungen stehen aus.

## Erneuter Befund beim Refresh und am Fanclub-Porträt

Die Aufnahme um 19:59 zeigte das Foto ohne die Bedienelemente des Feeds. Die frühere Messung bei 156 ms belegte die Anzeige des Fotos. Sie erfasste weder das Fanclub-Porträt noch die übrige Bedienung beim ersten Bildaufbau. Im privaten Besitzer-Feed ließ sich der zweite Fehler nach 684 Sekunden Ruhezeit wieder beobachten. Das Hero-Foto war da, das Fanclub-Symbol zeigte einen Platzhalter, und bei Herz und Kommentaren fehlten die Zahlen.

Der Besitzer-Webstart zeigte das Foto zunächst allein. Jetzt verwendet er für Titel, Aktionen und Navigation dieselbe Darstellung wie der Besucher-Feed und übergibt die Bedienung an Flutter. Der erste Klick wird für denselben Avatar und dieselbe Anmeldung übernommen. Beim Fanclub-Porträt verwendete der Feed die externe Bildadresse erneut, obwohl „Meine Avatare“ die passende Miniatur bereits gespeichert hatte. Beide Ansichten lesen jetzt dieselbe Miniatur für das bestätigte Konto, den Avatar und die aktuelle Bildadresse. Im öffentlichen Feed kann das Porträt aus den bereits geladenen Bilddaten kommen. Die Fotogalerie verwendet auch ohne Anmeldung das gewählte Original. [Besitzer-Feed](../../web/owner-hero-start.js) · [Avatarliste](../../web/avatar-list-start.js) · [Besucher-Feed](../../web/guest-discovery-start.js)

Der Start hatte mehrere Werte gemeinsam von der Bestätigung der persönlichen Herz-Markierung abhängig gemacht. Herzanzahl, Kommentaranzahl und Favoritenstern übernehmen jetzt ihre jeweils bestätigten Werte. Die persönliche Auswahl gehört zur jeweiligen Anmeldung. Als Gast kann der öffentliche Herzzähler verwendet werden. Die App übernimmt spätere bestätigte Änderungen. Eine entzogene Berechtigung beendet die private Vorschau. [Bestätigung der Werte](../../web/guest-discovery-start.js) · [Übergabe an die interaktive Ansicht](../../lib/widgets/avatar_community.dart) · [Prüfung der Besitzrechte](../../test/owner_hero_reload.cjs)

Im angemeldeten privaten Struppi-Feed zeigte die erste Aufnahme beim warmen Refresh nach **136 ms** das Fanclub-Porträt, den ausgewählten Stern, ein Herz und einen Kommentar. Das Porträt kam aus einer lokalen Daten-URL mit 216 Pixeln Breite. Ein weiterer Durchlauf begann bei „Meine Avatare“. Ein Klick auf Struppis Kartenfoto öffnete den Feed. Nach dem Refresh wurde der Klick auf das Fanclub-Porträt bei **430 ms** erfasst und öffnete das Blatt „Fanclub · Struppi“. Nach dem Schließen führte „Meine Avatare“ zurück zur Karte mit Porträt, „Privat“ und „Embed-Link“. Die Werte sind Zeiten bis zur jeweiligen Beobachtung. Die zeitabhängige Musikeinblendung gehört nicht zu den gemessenen Cachetreffern.

### Fanclub und Zähler im privaten Besitzer-Feed

Ein weiterer Fehler trat beim Übergang zur interaktiven Ansicht auf. Firestore erlaubt dem Eigentümer, die Herz- und Kommentaranzahl seines privaten Avatars zu lesen. Die persönliche Herz-Markierung und einzelne Diskussionsbeiträge lassen sich nur bei öffentlichen Avataren lesen. Die App abonnierte die persönliche Markierung auch bei privaten Avataren. Traf die Ablehnung nach dem erfolgreichen Lesen der Zahlen ein, ersetzte sie die Leiste durch „Erneut laden“. Der private Feed fragt jetzt nur die erlaubte Zusammenfassung ab. Herz und Kommentarzahl sind dort lesbar, der Favoritenstern und der Fanclub bleiben bedienbar. Wechselt die Sichtbarkeit, wird die Ansicht mit den zugehörigen Abfragen neu aufgebaut. [Zugriffsregeln](../../firestore.rules) · [Community-Ansicht](../../lib/widgets/avatar_community.dart) · [Darstellung der Aktionen](../../assets/community/avatar_panel_v3.html)

Im ursprünglichen Besitzer-Tab zeigte der Refresh nach **631,96 Sekunden ohne Bedienung** in der ersten Aufnahme nach **166 ms** dasselbe Foto in der rosa Tasche, das Fanclub-Porträt, einen ausgewählten Stern, ein Herz und einen Kommentar. Beim nachfolgenden Warmtest mit korrigierter privater Abfrage zeigte die erste Vollbildaufnahme nach **162 ms** ebenfalls Foto, Porträt, Titel, Navigation und dieselben drei Werte. Nach der Übergabe zeigte Flutter die Zahlen weiterhin an. Die Oberflächenprüfung bestätigte außerdem, dass die beiden privaten Zähler keine öffentliche Schreibaktion anbieten.

**Schlussmessung im aktualisierten lokalen Build.** Nach 605,02 Sekunden Ruhezeit im privaten Struppi-Tab zeigte die erste Vollbildaufnahme bei **223 ms** dasselbe scharfe Foto wie unmittelbar vor dem Refresh. Fanclub-Porträt, Name, Beschreibung, ausgewählter Stern, Herz 1, Kommentare 1 und Navigation waren bereits sichtbar. Weitere Aufnahmen bei 290, 357 und 426 ms sowie die anschließende Kontrolle der interaktiven Ansicht bestätigten die Leiste samt Porträt. Die laufende Musik-Einblendung der Timeline war im ersten Bild noch nicht sichtbar.

### Öffentlicher Besucher-Feed mit und ohne Anmeldung

Für beide Rollen liefen getrennte Browser-Sitzungen mit demselben öffentlichen Testavatar, der regulären Feed-Oberfläche und einem lokalen Firebase-Emulator. Die kleine Originaldatei des Testavatars ist ein Logo. Die Zeiten messen die erste ausgewertete Bildschirmaufnahme, keine garantierte Ladezeit.

- **Gast.** Nach 606,29 Sekunden ohne Bedienung waren das zuvor gewählte Foto, Fanclub-Porträt und Gastaktionen bei 126 ms sichtbar. In dieser Aufnahme fehlte unter dem Herz noch die zuvor angezeigte Null. Beim Gast-Refresh übernimmt die Oberfläche den bereits bestätigten öffentlichen Zähler jetzt auch während der Wiederherstellung der Anmeldung. Die Vollbildaufnahme bei einer warmen Wiederholung zeigte die Null zusammen mit dem Porträt nach 144 ms.
- **Angemeldeter Besucher.** Eine erste Aufnahme bei einem früheren Aufruf zeigte nach 127 ms noch den Hintergrund, eine warme Wiederholung nach 139 ms bereits das Foto. Nach 606,34 Sekunden Ruhezeit erschien erneut zunächst der Hintergrund. Der Browser meldete für diesen Durchlauf, dass der Firestore-Dienst zehn Sekunden lang keine Antwort gab. Die Ansicht erhielt später die Freigabe und zeigte den Avatar an. Nach dem Schließen der parallel geöffneten Zugangstests waren beim nächsten warmen Refresh bereits nach 142 ms Foto, Porträt, Titel, Navigation und die beiden bestätigten Nullwerte sichtbar. Die zeitliche Überlappung belegt für sich genommen keine Ursache für den Verbindungsfehler.
- **Geschützter Gegenfall.** Der abgemeldete Besucher sah beim privaten Avatar die Aufforderung zur Anmeldung, das fremde angemeldete Konto ohne Beitritt die Passwortabfrage. Beide Ansichten gaben in diesem Zustand kein privates Porträt aus.

Bei der Wiederholung blieben die beiden öffentlichen Sitzungen durchgehend als Mitglied beziehungsweise Gast geöffnet. Das jeweils erste und das unmittelbar vor dem Refresh aufgenommene Vollbild zeigten dasselbe Motiv. Die weiteren Aufnahmen während der Übergabe zeigten dieselben Zähler und Bedienelemente.

| Öffentlicher Besucherlink | Echte Ruhezeit | Erste Vollbildaufnahme nach Refresh | Sichtbar |
|---|---:|---:|---|
| Angemeldetes fremdes Konto | 623,17 s | 371 ms | Gewähltes Foto, Fanclub-Porträt, Name, Herz 0, Kommentarzahl 0, leerer Favoritenstern und Navigation |
| Abgemeldeter Gast | 630,25 s | 169 ms | Gewähltes Foto, Fanclub-Porträt, Name, öffentlicher Herzzähler 0 und Teilen |

Der anschließende Lauf mit der aktualisierten Community-Ansicht bestätigte das Verhalten beider Rollen auch nach der Übernahme durch Flutter. Das Mitglied konnte „Kommentare“ öffnen und wieder zum unveränderten Avatar zurückkehren. Die öffentliche Gastansicht zeigte den bestätigten Herzzähler.

### Lokaler Lieferstand

54 JavaScript-Tests für den Webstart, Medien und Besitzerwechsel, 25 Flutter-Tests für den Sitzungsspeicher und den Medienwechsel sowie 2 Community-Tests am lokalen Firebase-Emulator bestanden. Die gezielte Dart-Analyse ergab 9 Warnungen und 47 Hinweise, ohne Analysefehler. In der lokalen Vorschau läuft der Dev-Build `release-2659703346`. Der getrennt kompilierte Prod-Build trägt die Kennung `release-368336019`. Projektbindung, eingebetteter Startcode, Worker, Porträtskript und Community-Oberfläche beider Builds wurden mit dem Quellstand verglichen. Die Veröffentlichung steht aus. [Prüfregel für Besitzer und Besucher](../../AGENTS.md) · [Gast- und Mitglieder-Refresh](../../test/guest_share_return.cjs) · [Besitzer-Refresh](../../test/owner_hero_reload.cjs) · [Community im Emulator](../../functions/test/avatar_community.test.cjs)
## Video-Refresh in der privaten Besitzeransicht

Die Aufnahmen um 21:14 Uhr zeigen das laufende Video und anschließend den grauen Ladebildschirm. Der Startcode für die private Besitzeransicht schrieb beim Verlassen nur einen Fotozustand. Bei bestätigtem Videomodus beendete er die Startansicht. Die früheren Messungen mit ausgewähltem Foto deckten diesen Fall nicht ab.

Der lokale Build `release-1183222106` übernimmt für dasselbe Video die Abspielstelle. Der bestehende Worker prüft Anmeldung, Besitz, Quelle und Medienwahl und kann bereits geladene Videodaten für denselben Tab bereitstellen. Flutter übernimmt anschließend den laufenden Player.

Beim warmen Browser-Refresh auf Struppis Route mit `?view=owner` stand das 15-sekündige Video unmittelbar vorher bei 3,840 s. Nach 145 ms war es in der Startansicht bei 3,893 s sichtbar und spielte. Eine Aufnahme zeigte das Videomotiv. Nach der Übergabe spielte es im interaktiven Feed bei 8,780 s weiter. Dieser Lauf erfasste den angemeldeten Besitzer, einen privaten Avatar und einen direkten Refresh. Öffentliche Besucher, fremde Konten, abgemeldete Personen und eine zehnminütige Pause waren außerhalb dieses Videolaufs.

## Zweimal Video neu laden und auf „Fotos“ wechseln

Die drei Aufnahmen ab 21:22:14 zeigen das Video, das graue Personensymbol und schließlich Struppis Foto. Der vorangegangene Test endete beim laufenden Video. Im Videomodus baute der Feed das große Foto erst beim Klick auf „Fotos“ auf. Gleichzeitig konnte der Startcode der Besitzeransicht den übernommenen Player bereits beim Wechsel der Medienwahl freigeben.

Der Feed hält das gewählte Foto für den aktuellen Avatar schon während der Wiedergabe bereit. Beim Wechsel pausiert das Video. Sein letztes Bild bleibt sichtbar, bis der erste Bildframe des Fotos vorliegt. Der Startcode erhält bei einem schnellen zweiten Refresh die gültige Medienauswahl und Abspielstelle. Ändern sich Konto, Zugriff oder Videoquelle, verwirft er den bisherigen Player.

| Browserablauf im lokalen Dev-Build `release-429612112` | Beobachtung |
|---|---|
| Struppi, privater Avatar, angemeldeter Besitzer. Video zweimal neu geladen, danach „Fotos“ im interaktiven Feed gewählt. | Nach den beiden Refreshs spielte das Video bei 8,304 s und 8,416 s. Die erste Aufnahme 77 ms nach dem Klick zeigte bereits Struppis Foto. |
| Gleicher Tab, „Fotos“ noch während des zweiten Seitenstarts gewählt. | Die erste Aufnahme nach dem Klick zeigte das Videobild. Die spätere Aufnahme zeigte das Foto bei pausiertem Video. Auch beim folgenden Refresh blieb dasselbe Fotomotiv sichtbar. |
| Öffentlicher Testavatar im lokalen Emulator. Besitzer, fremdes angemeldetes Konto und abgemeldeter Gast. | In allen drei Sitzungen erschien nach zwei Video-Refreshs und dem Klick das gewählte Testfoto. Der Player pausierte. |
| Privater Testavatar, fremdes Konto und Gast, jeweils über Besucher- und Besitzerlink geöffnet. | Beide Links zeigten den Zugriffshinweis. Die Gastansicht bot die Anmeldung an. |

44 JavaScript-Tests für den Webstart und 4 Flutter-Tests zum Medienwechsel bestanden. Der Fehlerablauf wurde in der lokalen Vorschau geprüft. Die 77 ms bezeichnen den Zeitpunkt der ersten Aufnahme in Struppis Tab. [Verbindliche Regel für Besitzer, Besucher und Anmeldestatus](../../AGENTS.md)

## Früher Klick vom Hero-Foto zum Video nach dem Refresh

Der vorangegangene Test endete beim Foto. In Struppis privater Besitzeransicht zeigte der bisherige Build 268 ms nach dem Klick auf „Video“ noch die Fotoleiste. In der Startansicht befand sich zu diesem Zeitpunkt kein Videoelement. Der Klickhandler merkte die Aktion bis zur Flutter-Übergabe vor. In der [freigegebenen Referenz vom 4. Dezember](2026-12-04_avatar_ok_refresh.md) bereitet der öffentliche Feed den Player bereits im Fotomodus vor. Der spätere private Besitzerstart hatte diesen Schritt ausgelassen.

Im lokalen Dev-Build `release-2303093420` bereitet die Besitzeransicht das bestätigte Video hinter dem sichtbaren Foto vor. Der erste Klick startet diesen Player und aktualisiert die Medienwahl. Flutter übernimmt dieselbe Wiedergabe und speichert die Auswahl. Der öffentliche Start verwendet dafür seinen vorhandenen Player.

| Ansicht | Browserbeobachtung |
|---|---|
| Struppi, privat, angemeldeter Besitzer, `?view=owner` | Im Fotomodus war das Video bei 6,283 s pausiert. Nach dem Refresh und einem Klick war es bei der Messung 176 ms nach Auslösen des Klicks bei 6,292 s in der sichtbaren Startansicht in Wiedergabe. Die Aufnahme zeigte die Videoszene. Nach der Übergabe lief es im interaktiven Feed bei 10,545 s weiter. |
| Öffentlicher Testavatar im Emulator, Gast und angemeldeter Besitzer | Der erste Klick startete das Video jeweils bereits in der HTML-Startansicht. Auch nach der Übergabe spielte es im Feed. |
| Öffentlicher Testavatar im Emulator, fremdes angemeldetes Konto | Die Fotowahl blieb beim Refresh erhalten. Der Klick im interaktiven Feed startete die Wiedergabe. Ein Klick vor der Flutter-Übergabe konnte in dieser Sitzung nicht gemessen werden. |

Die drei Prüfdateien für den Webstart bestanden mit 44 Tests. Die Dart-Analyse der beiden geänderten Dateien meldete 49 Warnungen und Hinweise und keine Fehler. Die zuvor dokumentierten privaten Zugriffssperren wurden in diesem Lauf nicht erneut im Browser geprüft. Die Browserwerte stammen aus der lokalen Vorschau und dem lokalen Emulator.

## Erneute Abnahme der Avatar-Refreshs am 8. Dezember

Im angemeldeten Tab auf Port 8080 ließ sich der neue Fehler mit Struppis privatem Besitzerlink reproduzieren. Wer während des Seitenstarts vom Video auf „Fotos“ wechselte und sofort nochmals neu lud, konnte wieder im Video landen. HTML hatte den Klick angenommen, während Flutter noch die alte Auswahl kannte. Selbst mit richtigem Foto fehlten in frühen Aufnahmen zeitweise Name, Beschreibung und Aktionsleiste. Die weiter oben genannten **176 ms** messen den Wechsel **nach einem Klick**. Für den Foto-Refresh zählt die Aufnahme des neu geladenen Dokuments. [Freigegebener Referenzablauf](2026-12-04_avatar_ok_refresh.md)

Der Seitenstart übergibt die letzte tatsächlich sichtbare Auswahl mit Avatar, Anmeldung, Quelle und Medienstand. Er hält das gewählte Original bis zur Übernahme bereit. Im Fotomodus pausiert der vorbereitete Player an seiner Abspielstelle. Die frühe Beschriftung und die rechte Leiste verwenden dieselben Darstellungsfunktionen wie die interaktive Ansicht. Persönliche Zustände wie der Favoritenstern hängen an der bestätigten Anmeldung. [Besitzerstart](../../web/owner-hero-start.js) · [Öffentlicher Start und Medienwechsel](../../web/guest-discovery-start.js) · [Gemeinsame Darstellung](../../assets/community/avatar_panel_v3.html)

### Foto, Video und Abspielstelle

Die Millisekunden in dieser Tabelle bezeichnen den Zeitpunkt der ersten ausgewerteten Browseraufnahme oder Medienabfrage. Die erste physische Bildschirmausgabe lässt sich daraus nicht auf die Millisekunde bestimmen. Die öffentlichen Medien stammen aus einem lokalen Testavatar mit Logofoto und Kerzenvideo. Struppi wurde im bestehenden angemeldeten Besitzerkonto geprüft.

| Route und Rolle | Beobachtung beim warmen Reload und Wechsel |
|---|---|
| Struppi, privat, Besitzer, `#/feed/<id>?view=owner` | Nach 618,756 s Ruhe zeigte die erste Vollbildaufnahme bei 107 ms Struppi in der rosa Tasche. Auch bei der Übergabe nach 1458 ms waren Foto, Fanclub-Porträt, Name, Beschreibung, ausgewählter Stern, Herz 1, Kommentare 1 und Navigation sichtbar. Das Video blieb bei 9,392 s pausiert. In einem eigenen Klicklauf lief es 138 ms nach „Video“ bei 8,253 s und nach der Übergabe bei 9,363 s. „Fotos“ pausierte es wieder. |
| Öffentlich, Besitzer, `#/feed/<id>` | Video von 5,044 auf 5,094 s bei der ersten Abfrage nach 111 ms. Beim Foto-Refresh blieb die Pause bei 5,409 s, Fotoaufnahme bei 90 ms. „Video“ setzte bei 5,419 s fort. |
| Öffentlich, fremdes Mitglied, gleicher Besucherlink | Video von 0,196 auf 0,250 s bei 89 ms. Fotoaufnahme bei 81 ms, Pause bei 0,479 s. Der Rückwechsel setzte bei 0,489 s fort. |
| Öffentlich, Gast, gleicher Besucherlink | Video von 0,181 auf 0,228 s bei 96 ms. Fotoaufnahme bei 99 ms, Pause bei 0,478 s. Der Rückwechsel setzte bei 0,485 s fort. Nach 630,277 s Ruhe zeigten die Vollbilder vor dem Refresh, bei 125 ms und nach der Übergabe bei 742 ms dasselbe Foto, den Namen und die Gastaktionen. |
| Öffentlich, angemeldete Startseite `#/home` | Video von 3,999 auf 4,031 s bei 84 ms. Foto bei 115 ms und identische Pause bei 4,270 s. Der Rückwechsel setzte bei 4,278 s fort. |
| Öffentlich, Gast, `#/explore` | Früher Klick auf „Video“ startete die Wiedergabe bereits im HTML. Sie lief nach der Übergabe weiter. Der frühe Gegenklick pausierte bei 6,444 s. Der folgende Reload zeigte das gewählte Logofoto samt Werkzeugleiste und Verlauf bei 91 ms und im interaktiven Feed bei 493 ms. |

### Links, Listen und private Zugänge

| Einstieg | Im lokalen Browser geprüft |
|---|---|
| Öffentlicher Besitzerlink | Besitzer, fremdes Mitglied und Gast erreichten über `?view=owner` den öffentlich bestätigten Besucher-Feed. Auf diesem Ziel funktioniert der nächste direkte Reload über denselben Medienzustand. Beim früheren fremden Besitzerlink war das erste Bild weiß. |
| Frühere Avatarlinks | `#/avatar-chat?avatarId=<id>&mode=private` öffnet im heutigen Flutter-Router den Avatar-Feed. Der alte HTML-Start ließ diesen Fall aus. Beim öffentlichen Testavatar war die erste Aufnahme bei 72 ms weiß. Nach Angleichung an den Router war bei 90 ms das gewählte Logofoto zu sehen. Der Server entscheidet auch bei diesem Link über die Veröffentlichung. |
| „Meine Avatare“, Besitzer | Struppis Porträt, Name, Privatstatus und Embed-Aktion waren in der Aufnahme bei 72 ms sichtbar. Porträt, Besitzer-Feed und Browser-Zurück führten wieder zur selben Karte. |
| „Favoriten“, öffentliche Karte | Name, Bild und Stern waren bei 87 ms sichtbar. Ein früher Klick im HTML öffnete den Avatar samt Bedienelementen. |
| „Favoriten“, eigene private Karte | Vor der Korrektur war die Liste bis auf den Seitenzähler leer. Nun erschienen nach Besitzbestätigung Struppis Name, Bild und Stern. Beim direkten Warmstart war bei 65 ms die neutrale Karte „Avatar“ mit Stern zu sehen. Auch ihr früher Klick führte zur richtigen Besitzerroute. Browser-Zurück stellte die Karte wieder her. |
| Gast, `#/avatar-list` und `#/favorites` | Beide geschützten Listen führten beim Neuladen zur öffentlichen Einstiegsseite mit Anmelden und Registrieren. |
| Privater Avatar, fremdes Konto und Gast | Auf Besucher- und Besitzerlink verlangte das fremde Konto ohne Beitritt das Passwort. Nach erfolgreichem Beitritt öffneten beide Links den freigegebenen Avatar. Der Gast sah auf beiden Links den Anmeldehinweis. Vor dem Zugang erschien kein privates Medium. |
| Privater Besucherlink, Besitzer und freigeschaltetes fremdes Konto | Der Besitzer konnte Video 2 auswählen und beim Reload wieder öffnen. Beim fremden Mitglied sprang der frühere Stand von Video 2 bei 5,207 s auf Foto 1 zurück. Nach der Korrektur blieb 2/2 gewählt, und das laufende Video setzte von 1,604 auf 1,635 s fort. Auch Foto 1 ließ sich auswählen und neu laden. |
| Einbettung auf einem zweiten lokalen Port | Beim öffentlichen Avatar zeigte die erste Aufnahme nach 88 ms das Logofoto mit Aktionen. Bei der geschützten Einbettung blieb nach dem Reload der äußeren Seite Video 2/2 ausgewählt. Der Decoder meldete 1280 Pixel Breite und vorbereitete Wiedergabe. |

Die private Galerie speichert Auswahl und Zeit getrennt nach Projekt, Konto, Anmeldung, Avatar und Zugangsversion. Ihr begrenzter Arbeitsspeicher kann die zuletzt gelesenen Dateien im selben Tab weitergeben. Der Medienaufruf prüft den aktuellen Zugriff, den angeforderten Medieneintrag und die Generation im Storage. Im warmen Lauf bestätigte der Server das vorhandene Video mit **null übertragenen Videobytes**. Bei einer neuen Generation wird die Datei erneut gelesen. Der Emulatortest prüft auch die erneute Passwortpflicht und die Ablehnung nach einer Sperre. [Geschützte Ansicht](../../lib/screens/private_avatar_screen.dart) · [Privater Dateispeicher](../../web/private-gallery-cache.js) · [Serverprüfung](../../functions/src/avatarAccess.ts) · [Zugriffstest](../../functions/test/avatar_access_moderation.test.cjs)

### Gegenproben und letzter Lauf auf Port 8080

- **Struppis privater Besitzer-Feed.** Bei einem Buildwechsel war das Foto sofort richtig, der Stern zunächst leer und die bestätigten Zähler erst in Flutter sichtbar. Der Besitzerstart ordnet die bestätigte Leiste jetzt der aktuellen Anmeldung und dem vom Worker bestätigten Besitzerdokument zu. Er hält auch die Abspielstelle eines pausierten, inzwischen freigegebenen Players fest. In der Schlussprüfung auf Port 8080 war vor dem Refresh Struppis Gesicht unter einer grünen Decke zu sehen. Bei 91 ms und nach der Übergabe bei 1521 ms waren dasselbe Foto, das runde Porträt, Name, Beschreibung, ausgewählter Stern, Herz 1, Kommentare 1 und Navigation sichtbar. Die zeitabhängige Musiknote war vor dem Reload sichtbar und fehlte in der frühen Startansicht. [Besitzerstart](../../web/owner-hero-start.js) · [Test für zwei schnelle Reloads und neue Worker](../../test/owner_hero_reload.cjs)
- **Öffentlicher Feed, fremdes Mitglied.** Nach 650,923 s Ruhe zeigte ein Zwischenstand bei 148 ms das richtige Foto mit leerem Stern. Nach der Korrektur blieben bei einer neuen echten Pause von 625,445 s Foto, Porträt, Name, ausgewählter Stern und bestätigte Zähler bei 130 ms und in Flutter bei 690 ms erhalten. Das Testkonto ohne eigene Avatare sah vor und nach dem Listen-Reload „Noch keine Avatare“.
- **Freigegebene private Besuchergalerie.** Der Browser wies beim automatischen Fortsetzen mit Ton die Wiedergabe zurück. Dabei verschwand das gewählte Video. Die Galerie übernimmt jetzt nach dem Reload das laufende Video zunächst stumm. Der Tipp auf „Audio“ schaltete den Ton bei laufendem Video wieder ein. In drei warmen Reloads blieb Video 2/2 gewählt und spielte von 5,681 auf 5,708 s, von 5,844 auf 5,894 s und von 6,038 auf 6,092 s weiter. Die ersten Messungen der bewegten Wiedergabe lagen bei 420, 413 und 441 ms. Auch ein am Ende pausiertes Video behielt seine Position bei 7,003 s. Der Wechsel zu Foto 1 und dessen Reload zeigten wieder das Logofoto.
- **Sichtbare Grenze beim privaten Zugriff.** Die frühe Aufnahme der warmen Besuchergalerie bei 68 ms zeigte Hintergrund und Navigation. Das geschützte Medium erschien nach der aktuellen Zugangs- und Dateiprüfung. Bei Entzug des Zugangs mit bereits gefülltem Cache erschien sofort „Gesperrt“. Auch nach dem Neuladen war die Ansicht gesperrt und enthielt kein Video. Nach Aufhebung der Sperre öffnete sich die Galerie wieder. Der Sofortstart für bereits bestätigte Besitzer-Feeds und öffentliche Feeds lässt sich aus dieser Messung nicht auf geschützte Besucher übertragen.
- **Rückkehr nach einem Tag.** Ein isolierter lokaler Browsertest stellte die Uhr von Seite und Feed-Worker um 24 Stunden und eine Minute vor. Der erste Worker wurde beendet. Nach neuer Bestätigung der öffentlichen Revision lieferte IndexedDB im Startseiten- und Direktavatarpfad jeweils alle 1.232.477 Videobytes. Der Browser spielte den lokalen Blob von 2,500 auf 2,682 bzw. 2,680 s ab. Bei 48 Stunden und einer Minute verwarfen beide Pfade Abspielstand und Datei. Dies war ein Test der aktuellen Worker und des echten Browserspeichers mit emulierter Zeit. Die oben genannten Pausen von mehr als zehn Minuten wurden in Echtzeit gemessen.

Die lokale Vorschau auf Port 8080 verwendet `release-2575589740` für `hauau-dev`. Der lokal kompilierte Prod-Stand ist `release-1600783609` für `hauau-prod`. Projektbindungen, die eingebettete Feed-Oberfläche und die ausgelieferten Startskripte wurden in beiden Builds geprüft. Die Rollen- und Sperrtests liefen mit lokalen Testkonten und Firebase-Emulatoren. Die gehosteten Umgebungen wurden in diesem Lauf nicht veröffentlicht oder visuell geprüft.

67 Flutter-Tests und 65 JavaScript-, Browser- und Firebase-Tests bestanden. In den abschließenden Läufen wurde kein Fall übersprungen. Der TypeScript-Build der Functions war erfolgreich. Die gezielte Dart-Analyse meldete 9 Warnungen, 55 Hinweise und keine Fehler.

## 9. Dezember 2026 · Warmer Reload der freigeschalteten privaten Besuchergalerie

Im früheren Lauf zeigte die erste Aufnahme Hintergrund und Navigation. Das laufende Video war erst nach 413–441 ms messbar. Die Galerie prüft jetzt bereits während des Dokumentstarts die aktuelle Anmeldung, die Freigabe und die Storage-Generation der gewählten Datei. Bei Bestätigung zeigt sie die vorhandene Originaldatei aus dem Arbeitsspeicher. Flutter übernimmt dasselbe Bild- oder Videoelement. Ein laufendes Video setzt zunächst stumm fort. Die Messungen stammen aus dem Codex-Browser mit dem lokalen Testavatar, einer regulären Passwortmitgliedschaft und den lokalen Firebase-Emulatoren. [Galerie-Start](../../web/private-gallery-start.js) · [Freigabe im Worker](../../web/private-gallery-authorization.js) · [Serverprüfung](../../functions/src/avatarAccess.ts)

| Prüfung | Beobachtung |
|---|---|
| Foto 1/2, freigeschalteter Besucher | Die erste Aufnahme bei 78 ms zeigte das Hauau-Logofoto, Name, Beschreibung, ausgewählten Stern und die Navigation. Das Bild war bei 57 ms dekomprimiert und eingebunden. Der Browser meldete den ersten inhaltlichen Bildaufbau bei 88 ms. In der bedienbaren Ansicht war es weiterhin dasselbe Bildelement. Ein Klick auf den frühen Galeriepfeil öffnete Video 2/2. |
| Laufendes Video 2/2, gleicher Besucher | Vor dem Reload stand die Kerzenflamme bei 1,100 s. Die erste Aufnahme bei 77 ms zeigte das laufende Video bei 1,121 s. Es war bei 55,6 ms eingebunden, vor dem ersten inhaltlichen Bildaufbau bei 88 ms. Der Browser meldete aufeinanderfolgende präsentierte Videoframes bei 1,120, 1,160 und 1,200 s. In Flutter lief derselbe Player bei 2,279 s weiter. Der Server bestätigte die gespeicherte Dateiversion, ohne die Videodatei erneut zu übertragen. |
| Sperre beim Reload mit Foto im Cache | Der lokale Testserver setzte die Sperre unmittelbar vor der Bearbeitung des Aufrufs mit der bekannten Dateigeneration. Die erste Aufnahme bei 100 ms enthielt nur den neutralen Hintergrund und die Navigation. Danach stand „Gesperrt“. Von Dokumentbeginn an wurden weder eine private Galerieansicht noch private Medien in die Seite eingefügt. |
| Sperre beim Reload mit laufendem Video im Cache | Das Video spielte unmittelbar vorher bei 0,602 s. Die erste Aufnahme bei 75 ms enthielt keine private Szene. Der DOM-Beobachter zählte null private Medienelemente, der Browser null Videoframes. Die Ansicht zeigte „Gesperrt“. Nach Aufhebung der Sperre öffnete sich die Galerie wieder. |

Die Aufnahmezeiten messen ab dem Reload-Befehl des Prüfclients. Die Angaben zum ersten inhaltlichen Bildaufbau stammen aus der Paint-Timing-Messung des neuen Dokuments. Die beiden Uhren haben unterschiedliche Startpunkte. Die Freigabe gilt jeweils für den gemessenen warmen Online-Reload. Bei fehlender Bestätigung bleibt die private Vorschau geschlossen.

### Besitzer-Feed, öffentlicher Feed und Listen

- **Struppis Besitzer-Feed auf Port 8080.** Beim ersten Reload nach dem Öffnen aus „Meine Avatare“ konnten der Stern leer und die bestätigten Zahlen unsichtbar sein. Die frühe Ansicht berücksichtigt jetzt auch Werte, die Flutter vor der Antwort des Besitzer-Dokuments erhalten hat. Der Worker ordnet die bestätigte Leiste dem jeweiligen Besitzer-Dokument zu und liest den Favoritenstatus aus dem bereits abonnierten Nutzerprofil. Bei erneut bestätigtem, unverändertem Dokument überstehen die Werte eine zwischenzeitliche Cache-Meldung. In einer Gegenprobe blieben Struppis Gesicht unter der grünen Decke, das runde Porträt, Name, Beschreibung, ausgewählter Stern, Herz 1 und Kommentare 1 vor dem Reload, bei 141 ms und bei 1655 ms sichtbar. Die zeitweilige Musiknote links gehörte in diesem Lauf nur zur Flutter-Ansicht. Beim Video-Reload lief Struppis Video von 4,925 auf 4,971 s weiter. Nach dem Wechsel zum Foto und erneutem Reload setzte der Rückwechsel bei 10,728 s fort. [Besitzer-Feed](../../web/owner-hero-start.js) · [Worker](../../web/owner-avatar-worker.js)
- **Favoriten und „Meine Avatare“.** Vor dem Fix ersetzte der erste Reload Struppis private Favoritenkarte durch „Avatar“ ohne Porträt. Nach der Korrektur nutzt die Favoritenliste beim direkten Reload die weiterhin bestätigte Besitzerabfrage. In der Aufnahme bei 62 ms und während der Übergabe bei 318 ms waren Name, Porträt und Stern sichtbar. Der frühe Klick öffnete den Besitzer-Feed. Browser-Zurück stellte die Karte wieder her. In „Meine Avatare“ zeigte die Aufnahme bei 46 ms Struppis Porträt, Namen und Privatstatus. [Favoritenliste](../../lib/screens/favorites_screen.dart) · [Webansicht für Listen](../../web/avatar-list-start.js)
- **Öffentlicher Feed.** Bei einem frischen fremden Konto konnte der vor der Anmeldung gestartete öffentliche Feed seine Wiedergabe noch der Gastsitzung zuordnen. In einem Lauf kam beim ersten Reload das Foto zurück, obwohl vorher das Video lief. Nach der Korrektur und einer Anmeldung auf einem frischen lokalen Ursprung zeigte die erste Aufnahme bei 171 ms die Kerzenflamme bei 3,011 s, zuvor 2,935 s. Beim Gegenwechsel zeigte die Aufnahme bei 134 ms das gewählte Logofoto. Öffentliches Besitzerkonto und Gast zeigten im warmen Foto-Reload ebenfalls das Logofoto. Der private Besucherlink zeigte als Gast den Hinweis für angemeldete Mitglieder und die Schaltfläche „Anmelden“. [Sitzungswechsel im öffentlichen Feed](../../web/guest-discovery-start.js)

65 Flutter-Tests, 56 JavaScript-Tests und der Firebase-Integrationstest für Zugang, Passwortwechsel und Sperre bestanden. Die Rollenmatrix mit Direktlinks, früheren Avatarlinks, Rückkehr, Listen, Einbettung und den längeren Ruhezeiten steht im vorangehenden Abschnitt. Die Browserwerte dieses Nachtrags wurden lokal erhoben.

Beim Wechsel vom instrumentierten Prüfstand auf die lokale Vorschau fehlten im ersten Bild noch die beiden Zähler. Der Regressionstest reproduzierte den Verlust mit einem neu verbundenen Worker, einer vorläufigen Antwort und demselben Besitzerdokument in anderer Feldreihenfolge. Der Foto-Start vergleicht die bestätigten Dokumentinhalte jetzt unabhängig von der Reihenfolge der Felder und bewahrt die bestätigten Werte während der vorläufigen Antwort. Ein geändertes oder gesperrtes Dokument verwirft die alten Werte. Nach der Korrektur zeigten das unmittelbar vorher aufgenommene Bild und die erste Aufnahme nach 92 ms auf Port 8080 Struppi unter der grünen Decke, Porträt, Name, gewählten Stern, Herz 1 und Kommentar 1. In der bedienbaren Ansicht waren die beiden Zähler ebenfalls 1. Alle 15 Tests des Besitzer-Reloads bestanden.

Vorschau und Dev-Ausgabe wurden lokal mit Projektbindung `hauau-dev` kompiliert, die Prod-Ausgabe mit `hauau-prod`. Die Zugriffsfunktion für den privaten Besucher wurde gegen lokale Firebase-Emulatoren geprüft.

## 9. Dezember 2026 · Wischen auf Home und ab Favoriten

Im Codex-Browser auf Port 19489 ließ der bisherige Favoritenaufruf nur einen Avatar öffnen. Beim Home-Refresh konnte die erste Ziehbewegung auf der bereits sichtbaren HTML-Ansicht verloren gehen. Nach dem Umbau blieb zunächst dieselbe Lücke beim direkten Reload eines geöffneten Favoriten. Die lokale Webversion übernimmt die frühe Geste jetzt auf beiden Wegen. Die Favoritenroute behält ihre Herkunft und liest die Reihenfolge aus der bestätigten Favoritenliste des angemeldeten Kontos.

| Einstieg im lokalen Emulator | Beobachtung im Browser |
| --- | --- |
| Mitglied, `#/favorites` | Nach dem Laden sowie nach Browser-Zurück waren „passwort“, „sichtbarkeit“ und „Wischtest“ gleichzeitig als drei Karten sichtbar. |
| Mitglied, Klick auf „passwort“ | Der freigegebene private Avatar öffnete sein Hero-Bild. Hochwischen führte über „sichtbarkeit“ zu „Wischtest“. Herunterwischen erreichte wieder „passwort“. |
| Mitglied, Refresh der Favoritenroute | Die erste unmittelbar nach dem Reload ausgelöste Geste führte von „passwort“ zu „sichtbarkeit“, beim nächsten Reload von „sichtbarkeit“ zu „Wischtest“ und nach dessen Reload wieder zurück zu „sichtbarkeit“. |
| Mitglied, `#/home` | Der persönliche Feed zeigte „sichtbarkeit“, „Wischtest“ und den freigegebenen privaten Favoriten „passwort“. Direkt nach dem Reload auf „Wischtest“ erreichte die erste Ziehbewegung „passwort“. In der Gegenrichtung führte die erste Geste nach einem Reload auf „passwort“ wieder zu „Wischtest“. |
| Mitglied, direkte Kartenwahl und Rückweg | „sichtbarkeit“ öffnete das in Home angezeigte Bild, „Wischtest“ sein laufendes stummes Video mit aktiver Schleife. Browser-Zurück nach einem Wischwechsel führte zur Liste. |
| Gast, Direktaufruf | „sichtbarkeit“ zeigte den öffentlichen Avatar. „passwort“ forderte zur Anmeldung auf. |
| Besitzer, Direktaufruf | „sichtbarkeit“ zeigte das Video. Beim direkten privaten Besitzeraufruf erschienen Name und Bedienelemente mit einem Platzhalter für das Medium. Die Medienwiedergabe in dieser Besitzeransicht ist offen. |

Den Passwortwechsel habe ich mit einem separaten lokalen Besitzer- und Mitgliedskonto geprüft. Vor dem Wechsel war „Zugangswechsel“ als dritter Avatar auf Home erreichbar. Als der Besitzer das Passwort änderte, wechselte die bereits offene Home-Ansicht zu „Wischtest“. Weiterwischen am Ende des Feeds holte den gesperrten Avatar nicht zurück. Alle drei Favoriten blieben gespeichert. Der betroffene Eintrag zeigte „Avatar“ und „Passwort erneut eingeben“ auf einem rötlichen Hintergrund. Ein Klick auf diesen Favoriten und der direkte Aufruf seiner Adresse nach einem Reload zeigten das Passwortfeld und „Avatar öffnen“ auf neutralem Hintergrund. Nach Eingabe des neuen Passworts öffnete sich „Zugangswechsel“. Er war auf Home wieder per Wischgeste erreichbar und erschien in den Favoriten wieder mit Namen in der regulären Kartenfarbe.

Die 36 vorhandenen JavaScript-Prüfungen in `test/guest_discovery_refresh.cjs` und `test/guest_share_return.cjs` bestanden. Die Wischgesten wurden mit Maus-Ziehen im lokalen Codex-Browser ausgeführt. Eine Prüfung auf einem Touchgerät und eine Veröffentlichung auf Dev oder Prod waren nicht Teil dieses Laufs.

### Nachprüfung des sichtbaren Home-Reloads

Vor der Korrektur enthielt die frühe Home-Ansicht für „passwort“ kein privates Hero-Medium. Nach der Korrektur lieferte die bestehende Prüfung von Zugang und Dateiversion das Foto bei 98 ms und das laufende Video bei 126 ms. Der Browser meldete den ersten inhaltlichen Bildaufbau bei 128 beziehungsweise 152 ms. In der ersten Vollbildaufnahme waren jeweils das gewählte Medium, Name, Beschreibung, Schalter und Navigation sichtbar. Flutter übernahm dasselbe Medienelement. Das Video lief von 1,84 Sekunden vor dem Reload bis zur Messung bei 2,51 Sekunden danach weiter. Die erste Geste nach dem Home-Reload wechselte in beide Richtungen zwischen „Wischtest“ und „passwort“. Geprüft wurde der bereits geöffnete, freigegebene Avatar im lokalen Codex-Browser auf Port 19489. Die 54 JavaScript-Prüfungen für Feed, Rückkehr, Mediendateien und privaten Zugriff bestanden.

### Medienauswahl mit sechs unterscheidbaren Testmotiven am 9. Dezember

Die drei bestehenden Avatare im lokalen Emulator verwenden die Dateien aus `test/support/avatar_hero_media`. „sichtbarkeit“ hat das Bergfoto und das Ballonvideo, „Wischtest“ das Leuchtturmfoto und das Segelbootvideo, „passwort“ das Mondfoto und das Kometenvideo. Jedes Motiv trägt Avatarname und Medienart. Die Videos dauern sechs Sekunden.

Beim angemeldeten Vergleichskonto erschien vor der Korrektur beim Öffnen von „sichtbarkeit“ zunächst das Ballonvideo, obwohl das Bergfoto gespeichert war. Nach der Korrektur zeigte bereits der Klick aus der Favoritenliste das Bergfoto. Beim Wischen zu „Wischtest“ und zurück erschienen Segelboot und Bergfoto entsprechend der Auswahl. Beim berechtigten Mitglied blieb auch die Auswahl des Kometenvideos beim Wegwischen und Zurückkehren erhalten. Anschließend wurde für „passwort“ das ursprüngliche Mondfoto wiederhergestellt.

Im abschließenden Lauf auf Port 19489 waren alle drei Favoritenkarten sichtbar. Nach dem Öffnen und Neuladen von „passwort“ führte Hochwischen von dessen Foto zum laufenden Ballonvideo und weiter zum laufenden Segelbootvideo. Herunterwischen erreichte über „sichtbarkeit“ wieder das Mondfoto. Auf Home erreichte die erste Ziehbewegung nach dem Neuladen von „Wischtest“ das Mondfoto und nach dem Neuladen von „passwort“ wieder das Segelbootvideo. In einem separaten Durchgang mit zwei Testtabs blieb eine erste Favoritengeste stehen. Firestore meldete dabei eine ausbleibende Antwort des Backends. Nach dem Schließen des Vergleichstabs gelang der oben beschriebene Durchlauf. Das Verhalten bei unterbrochener Verbindung und auf einem physischen Touchgerät bleibt offen.

56 JavaScript-Prüfungen für Feed, Rückkehr und Medienzugriff sowie 44 Flutter-Prüfungen für Sitzung, Medienwahl und privaten Einstieg bestanden. Die Laufzeitbeobachtungen betreffen den lokalen Web-Build mit Mitgliedskonten.

### Fünf vorausgeladene Hero-Medien am 9. Dezember

Home verwendet die nächsten fünf erreichbaren Avatare der Wischliste und lädt bei Bedarf die nächste öffentliche Verzeichnisseite. Im geöffneten Favoriten gilt die Reihenfolge der erreichbaren Favoriten. Der sichtbare Avatar belegt keinen der fünf Plätze. Öffentliche Bilder nutzen den Bildcache des Feeds. Für ein öffentliches Video bereitet der Browser einen stummen, pausierten Player am Videoanfang vor. Bei privaten Medien prüft der Server die Freigabe und vor der Anzeige die Dateigeneration. Der Vorlauf für private Videos umfasst den ersten vom Server gelieferten Abschnitt von höchstens 1 MiB.

| Prüfung im lokalen Codex-Browser | Beobachtung |
|---|---|
| Home, angemeldetes Konto ohne Favoriten, sieben öffentliche Avatare | Der erste Avatar war „sichtbarkeit“. Unter den fünf Nachfolgern lagen „Wischtest“ und vier öffentliche Prüfkarten. Noch vor der ersten Geste protokollierte der Medienserver die Bildanfragen für „Kreise“, „Farbbalken“ und „Raster“ sowie die Videoanfrage für „Wellen“ auf der zweiten Verzeichnisseite. „Farbbalken“ hatte Foto und Video, ausgewählt war Foto. |
| Nachrücken beim Wischen | Das Bild der sechsten Folgekarte „Streifen“ wurde erstmals nach dem ersten Wischen angefordert. Für die kurzen Prüfclips konnte der Browser bereits mit der ersten Anfrage die gesamte Datei übernehmen. |
| Erste Geste nach Home-Refresh | Der Aufwärts-Swipe wechselte von „sichtbarkeit“ zu „Wischtest“. Das sichtbare Video lief automatisch in Schleife. |
| Favoriten, Mitglied mit drei Einträgen | Die Liste zeigte „passwort“, „sichtbarkeit“ und „Wischtest“. „passwort“ öffnete mit dem Mondfoto. Nach dem Refresh wechselte die erste Aufwärtsgeste zu „sichtbarkeit“ mit laufendem Ballonvideo. Die Rückwärtsgeste führte wieder zu „passwort“. |

Nach der Bereinigung bestätigte ein weiterer Home-Refresh die Rückwärtsgeste von „passwort“ zu „Wischtest“. In der ersten Aufnahme nach der Geste war der untere Titelbereich leer. Die nächste Kontrolle zeigte „Wischtest“ mit laufendem Video. Vorwärts war wieder das Mondfoto von „passwort“ sichtbar.

Die fünf temporären öffentlichen Prüfkarten und das zusätzliche Testkonto wurden aus dem Emulator entfernt. Die drei Favoriten des vorhandenen Testmitglieds blieben erhalten. 46 Flutter-Tests und 56 JavaScript-Tests bestanden. Die Laufzeitprüfung erfolgte mit dem lokalen Web-Build.

### Durchgehender Titel beim ersten Wisch nach Home-Refresh

Im lokalen Codex-Browser auf Port 19489 wechselte das angemeldete, freigegebene Mitglied auf `#/home` von „passwort“ (Mondfoto) zu „Wischtest“ (Segelbootvideo). Bei der Zwischenprüfung lag ein leerer Animationsframe zwischen beiden Namen. Die Webansicht zeichnet die vorhandene Beschriftung jetzt während des ersten Flutter-Layouts und übernimmt dasselbe Titelelement in die interaktive Ansicht. Ein Fokuswechsel innerhalb von Flutter kann eine begonnene Startgeste nicht mehr abbrechen.

Der temporäre Messfühler in der lokalen Vorschau prüfte die sichtbare Titelzeile bei jedem Animationsframe. Im abschließenden Build ergaben sich bis zur ersten Aufnahme nach dem Wechsel folgende Folgen:

| Erste Geste nach Reload | Frames mit „passwort“ | Frames mit „Wischtest“ | Leere Titelframes |
|---|---:|---:|---:|
| Mausziehen während der Startansicht | 25 | 13 | 0 |
| Mausziehen nach vollständigem Home-Aufbau | 50 | 12 | 0 |
| Scrollgeste während der Startansicht | 24 | 9 | 0 |

Rückwischen erreichte „passwort“. Ein Klick auf „Wischtest“ öffnete die zugehörige Beschreibung, Schließen führte zur Karte zurück. Bei einem sofort wiederholten Reload konnte die Prüfung die kurzlebige private Startansicht einmal nicht erfassen. Der interaktive Titel war sichtbar. Der Scrolltest wurde nach einem weiteren warmen Reload durchgeführt. Die Messhilfe wurde danach aus der lokalen Vorschau entfernt. 55 JavaScript- und 23 Flutter-Tests bestanden. Die beiden plattformspezifischen Titel-Widgets bestanden die Dart-Analyse. Laufzeitprüfung für diesen Übergang mit dem berechtigten Mitglied im lokalen Desktop-Webbuild. Besitzer, Gäste, gesperrte Konten, physische Touchgeräte, Dev und Prod wurden in diesem Durchgang nicht separat geprüft.

### Privater Besitzer-Direktlink mit Storage-Dateien am 9. Dezember

Beim privaten Besitzerlink zu „passwort“ zeigte der lokale Codex-Browser zunächst das Personensymbol. Für Struppis Besitzerlink sind weiter oben erfolgreiche Foto- und Videoläufe vom 8. Dezember dokumentiert. Bei „passwort“ sind beide Hero-Dateien als `gs://`-Verweise gespeichert. Der direkte Besitzer-Feed versuchte, das Foto über die Netzwerkbildanzeige zu laden, und erkannte den Storage-Verweis des Videos nicht als abspielbare Webadresse.

Der Besitzer-Feed verwendet für diese Dateien nun den bestehenden privaten Medienabruf. Beim Start und bei der Übergabe an Flutter gilt die Medienwahl des bestätigten Besitzerkontos. Im sichtbaren Codex-Browser auf Port 19483 zeigte `#/feed/passwort?view=owner` das Mondfoto bzw. das laufende Kometenvideo. Beide Modi blieben auch bei einem Refresh unmittelbar nach dem Umschalten erhalten. Beim Video meldete der Player aktive Wiedergabe und Schleifenmodus. Der Gast-Direktaufruf zeigte die Anmeldeaufforderung. Der lokale Web-Build und 20 JavaScript-Tests für den Besitzer-Reload und den privaten Mediencache bestanden.

Beim berechtigten Mitglied auf Port 19489 waren alle drei Favoriten sichtbar. Nach dem Klick auf „passwort“ gelang die Folge „passwort“ → „sichtbarkeit“ → „Wischtest“ und zurück. Auch auf Home waren beim einzelnen Weiterwischen alle drei erreichbar. Unmittelbar nach einem Home-Refresh war der Wechsel unzuverlässig. In einem Lauf blieb die zweite kurze Aufwärtsgeste bei „Wischtest“ stehen. In einem weiteren Lauf nach Reload auf „passwort“ erschien nach der ersten Rückwärtsgeste „sichtbarkeit“, erwartet war „Wischtest“. Im Browserprotokoll standen auch Firestore-Zeitüberschreitungen. Ein ursächlicher Zusammenhang ist offen. Die Besitzerkorrektur wurde lokal geprüft.

### Kurze Home-Swipes unmittelbar nach dem Refresh am 9. Dezember

Ein reproduzierbarer Widget-Test zeigte, dass eine zweite kurze Aufwärtsgeste während des Gleitens zur zunächst letzten geladenen Karte verloren ging. Beim Nachladen der dritten Karte kam der Wechsel nicht an. Der Pager merkt sich die angeforderte nächste Karte jetzt auch während des Gleitens. Gesten aus der Startansicht bleiben dem sichtbaren Ausgangsavatar zugeordnet. Home prüft bekannte private Favoriten bereits parallel zum Laden des Profils. Für die Anzeige zählen die aktuellen Favoriten und die bestätigte Freigabe. Die bereits bestätigte private Startansicht bleibt während der Übergabe sichtbar.

In der lokalen Vorschau meldete Firestore bei einem früheren Versuch nach zehn Sekunden eine ausstehende Verbindung. Bei einem neuen Tab mit einer weiteren geöffneten Testansicht dauerte die Übergabe an den Feed einmal 9,24 Sekunden. Der Testclient nutzt jetzt einen separaten HTTP-Verbindungspool zum selben lokalen Firestore-Emulator. Bei einem frischen Mitglieds-Home ohne wiederherzustellende Karte wechselt die App bei ausbleibender Worker-Antwort nach 700 ms zum vorhandenen Live-Abruf. Das ist die Wartefrist für den Wechsel, keine Obergrenze für einen Netzwerkabruf.

Im sichtbaren Codex-Browser auf Port 19489 zeigte der zuletzt neu geöffnete Tab das Segelbootvideo von „Wischtest“. Das erste bereite Hero-Medium wurde bei 166 ms gemessen. Auf dem abschließenden Build folgten drei warme Reloads, je einer auf „Wischtest“, „passwort“ und „sichtbarkeit“. Das erste Hero-Medium war nach 162, 108 bzw. 168 ms bereit. Nach jedem Reload begann die erste Geste, sobald der Ausgangstitel sichtbar war. Die 18 kurzen Mausziehgesten über je 85 Pixel erreichten einzeln alle erwarteten Nachbarn. Vom Beginn der Geste bis zur Beobachtung des nächsten Titels vergingen 87–341 ms. Die Reihenfolge vorwärts war „sichtbarkeit“ → „Wischtest“ → „passwort“, rückwärts entsprechend umgekehrt. 13 Flutter-Gestentests und 59 JavaScript-Tests bestanden. Diese Zeiten gelten für die lokale Vorschau mit dem angemeldeten Testmitglied. Physische Touchgeräte, Dev und Prod wurden in dieser Prüfung nicht gemessen.

### Getrennte Scrollradimpulse im geöffneten Home-Tab

Die frühere Browserprüfung mit kurzen Ziehgesten deckte aufeinanderfolgende Radimpulse nicht ab. Im offenen Codex-Tab auf Port 19489 meldete der Pager beim Start zunächst die beiden öffentlichen Karten und nach der Freigabe zusätzlich „passwort“. Beim anschließenden Stillstand auf „Wischtest“ waren alle drei Karten im Pager. Zwei gleichgerichtete Radimpulse im Abstand von 67 ms wurden zu einem Schritt zusammengefasst. Der Fehler ließ sich auch in Gegenrichtung und bei kürzeren Impulsen von 85,4 Pixeln im Abstand von 34 ms nachstellen.

Die Startansicht und der Flutter-Pager berücksichtigen jetzt die zum Ereignis gehörenden Angaben des Browsers zu Radschritten und Nachlauf. Auf dem abschließenden Build führten zwei kleine Radschritte unmittelbar nach Refresh von „sichtbarkeit“ über „Wischtest“ zu „passwort“ und zwei weitere zurück. Die einzelnen Nachbarn wurden zusätzlich mit kleinen Radschritten und kurzen Ziehgesten in beiden Richtungen geprüft. Nach einer Bedienpause waren die drei Karten mit Ballonvideo, Segelbootvideo und Mondfoto weiterhin erreichbar.

Bei einem schnellen Doppelschritt auf „passwort“ zeigte eine Aufnahme bereits den Namen, während die Medienfläche kurz schwarz war. Die folgende Aufnahme zeigte das Mondfoto. Die Prüfhilfen für Kartenbestand und native Radereignisse wurden aus der Vorschau entfernt. 40 JavaScript- und 32 Flutter-Tests bestanden. Die Laufzeitprüfung erfolgte im lokalen Desktop-Webbuild mit dem Testmitglied. Physische Trackpads, Dev und Prod wurden hierbei nicht geprüft.

### Feed, Favoriten und Besitzerlink am Abend des 9. Dezember

**Favoriten.** In der bisherigen Flutter-Liste reservierte ein noch ausstehender Avatar-Datensatz einen unsichtbaren Platz. Beim Testmitglied erschien deshalb der schon gespeicherte Favorit „passwort“ später als die beiden öffentlichen Einträge. Die Liste zeichnet jetzt für jede bekannte Favoriten-ID des angemeldeten Kontos sofort eine anklickbare Zeile. Bis die freigegebenen Profildaten vorliegen, zeigt sie die ID und das Personensymbol. Die Berechtigung zum Öffnen privater Medien prüft weiterhin der private Medienabruf. Im lokalen Codex-Browser zeigte der warme Listen-Refresh alle drei Namen in der ersten Aufnahme. Der Klick auf „passwort“ öffnete das Mondfoto mit Titel.

**Hero und Ebenen beim Wischen.** Eine Cache-Meldung des öffentlichen Verzeichnis-Listeners konnte die aktuelle Karte samt Player verwerfen. Ein neuer Aufruf wartet jetzt auf die bestätigte Verzeichnisversion. Für die erneute Bestätigung bleibt die vorhandene Darstellung erhalten. Der obere und untere Verlauf liegen über dem Pager. Der Titel und die Bedienelemente erhalten ihren Darstellungszustand schon beim Aufbau. Bei den kurzen Vorwärts- und Rückwärtsschritten blieb der Verlauf sichtbar. Nach einem anfangs beobachteten grauen Personensymbol auf dem Rückweg bereitet der Pager zusätzlich die beiden unmittelbar benachbarten Ansichten vor. Der Medienvorlauf für die nächsten fünf Avatare und die gespeicherte Auswahl pro Avatar bleiben beim Feed.

**Gesten.** Zuvor startete ein Radimpuls nach 24 Pixeln bereits die Animation für eine volle Seite. Bei präzisen Scrollereignissen folgt die Karte jetzt der bis dahin tatsächlich zurückgelegten Strecke. Bei Bewegungsende gleitet sie höchstens zum direkten Nachbarn. Ein gezielter Test bewegt die Karte innerhalb derselben Geste vor und zurück und prüft den Zwischenstand sowie das Einrasten nach dem Loslassen.

**Privater Besitzerlink.** Im lokalen Besitzerkonto lag die aktuelle Freigabe für „passwort“ bei einem reproduzierten Warmstart bereits nach 87 ms vor. Nach 111 ms war auch das ausgewählte Video bereit. Die Startansicht wartete trotzdem auf eine zweite Verbindung für die Besitzeransicht. Deren Zeitlimit lief erst nach rund neun Sekunden ab. Wenn die Besitzeransicht bereits bereit ist, übernimmt sie das geprüfte Medium. Andernfalls zeichnet die bestehende private Ansicht nach der Prüfung derselben Datei sofort Medium und Titel. Im Codex-Browser erschien das Kometenvideo mit Titel nach rund 98 ms, der Browser meldete den ersten sichtbaren Inhalt nach 144 ms. Für das Mondfoto waren es 48 ms und 68 ms. Die Videowiedergabe lief stumm in Schleife. Der Gast sah beim Aufruf desselben privaten Avatars die Anmeldeaufforderung. Die angefallenen Millisekunden gelten für diese lokalen, warmen Aufrufe.

### Zuständigkeiten nach der Auslagerung

| Bereich | Datei und Verantwortung |
| --- | --- |
| Feed und Navigation | `lib/screens/explore_screen.dart` hat nach der Auslagerung und der Korrektur des privaten Medienwechsels 2.041 Zeilen. Vor der ersten Auslagerung waren es 4.532. Hier bleiben die Auswahl pro Avatar, die aktiven Player, der Medienvorlauf und der Wechsel zwischen den Karten. |
| Avatar-Karte | `lib/screens/explore_avatar_card.dart` zeichnet die Karte und positioniert ihre Ebenen. Sie nutzt den bestehenden Zustand des Feeds. |
| Startansicht und Profilquelle | `lib/widgets/home_directory_intro.dart` enthält den Home-Einstieg. `lib/widgets/avatar_feed_profiles.dart` wählt zwischen öffentlichem Verzeichnis und berechtigter Besitzeransicht. Beide Widget-Implementierungen wurden unverändert verschoben. Die bisherigen Imports über den Explore-Screen funktionieren weiterhin. |
| Soziale Netzwerke | `lib/widgets/avatar_social/avatar_social_menu.dart` beobachtet die verbundenen Anbieter des aktuellen Avatars und zeigt das Menü. Instagram, TikTok, LinkedIn und X liegen jeweils in einer eigenen Datei im selben Ordner. Das Menü meldet dem Feed über einen Callback, wenn dieser eine Einbettung anzeigen soll. |

Beim Abgleich vor und nach der Auslagerung stimmten die 14 mehrzeiligen Zeichenketten (einschließlich der HTML-Einbettungen), die Firestore-Collection-Aufrufe und die HTTPS-Adressen überein. Ein Widget-Test öffnet das Social-Menü, aktualisiert seine Einträge, schließt und öffnet es erneut und wechselt den Avatar. Er prüft, dass beim neuen Avatar die vorherige Subscription endet. Die Einbettungen bei den vier externen Anbietern waren nicht Bestandteil dieser lokalen Laufzeitprüfung.

Nach der Auslagerung bestanden lokal 58 Flutter-Tests und 64 JavaScript-Tests. Der Dart-Analyzer meldete 36 Warnungen und Hinweise und keine Fehler. Die Web-Release-Builds für den lokalen Test, Dev und Prod liefen durch. Die Startseite und die fünf geprüften JavaScript-Dateien der lokalen Vorschau stimmten bytegenau mit dem lokalen Release-Build überein.

### Wechsel von „Wischtest“ zum privaten Favoriten „passwort“

Beim Einrasten der privaten Karte gab der Vorlauf sein bereits sichtbares Medium frei. Die aktive Karte musste anschließend auf ihr erstes eigenes Bild warten. Das erzeugte einen sichtbaren Wechsel, auch wenn die Mediendaten schon vorlagen. Der Feed hält jetzt den bereits gezeichneten, freigegebenen Frame fest, bis das Originalfoto dekodiert ist oder der Player seinen ersten Videoframe meldet. Der Frame gehört zur konkreten Sitzung, Freigabe und Medienversion. Die Rückkehr zum Video übernimmt die gespeicherte Position derselben Datei. Die Browser-Symbolleiste behält beim Übergang ihr DOM-Element.

### Weitere Auslagerung aus der Avatar-Karte und den Social-Ansichten

| Bereich | Zuständigkeit nach der Änderung |
| --- | --- |
| Avatar-Karte | `explore_avatar_card.dart` sank von 549 auf 496 Zeilen. `avatar_feed_toolbar.dart` zeichnet die obere Leiste. `social_feed_overlay.dart` zeigt die Einbettung zwischen Leiste und Navigation. Auswahl, Freigabe und Wiedergabe verwaltet der Feed. |
| Social-Menü | `avatar_social_accounts.dart` liest die Anbieter, Profiladresse und Beitragslinks des jeweiligen Avatars. `avatar_social_menu.dart` betreut die bestehende Subscription beim Öffnen, Schließen und Avatarwechsel. |
| Beitragsübersicht und Einzelbeitrag | Alle vier Anbieter nutzen den gemeinsamen Dialograhmen. Instagram und TikTok haben jeweils eine eigene Datei für das Beitragsraster. Die TikTok-Seite und die Dialogansicht verwenden dasselbe Raster samt Thumbnail-Ladevorgang. LinkedIn und X verwenden das gemeinsame dreispaltige Raster mit ihren eigenen Kacheln. |

Die betroffenen Implementierungen umfassen mit den neuen Dateien 2.122 Zeilen gegenüber 2.468 zuvor. Der Vergleich je Anbieter ergab dieselben 14 mehrzeiligen Einbettungsvorlagen, dieselben URL-Ausdrücke und dieselben sieben WebView-Konfigurationen. Der Widget-Test prüft den Weg von der Übersicht zum Einzelbeitrag und zurück, das erneute Öffnen, das Schließen über die Randfläche, die Zurücknavigation und eine verspätete Schließen-Aktion. Externe Anbieter-Logins und deren Live-Inhalte waren nicht Teil des Tests.

Die lokale Flutter-Testsuite bestand mit 255 erfolgreichen Tests. Zwei Web-spezifische Fälle liefen separat in Chrome, zusammen mit weiteren Tests zu Profilmedien und Freigabelinks (25 erfolgreich). Die 68 JavaScript-Tests für Navigation, Reload, Mediencache und Rückkehr bestanden. Die gezielte Dart-Analyse ergab zehn Warnungen und zwanzig Hinweise in den betroffenen Dateien, ohne Fehler. Alle drei Web-Release-Builds (lokaler Emulator, Dev, Prod) wurden erfolgreich gebaut. Das ausgelieferte JS-Bundle der lokalen Vorschau auf Port 19489 stimmt bytegenau mit dem geprüften lokalen Build überein.

**Abnahme im sichtbaren Codex-Browser ab 22:33 Uhr.** Der einzige Tab blieb über eine Stunde auf Home beim privaten Avatar „passwort“, angemeldet als freigegebenes Testmitglied. Die erste Vollbildaufnahme direkt nach dem Refresh zeigte Kometenvideo, Titel, Verläufe, Favoritenstern und Navigation. Der Player spielte stumm in Schleife. Beim anschließenden Foto-Refresh zeigte schon die erste Aufnahme das Mondfoto mit Titel. Die kurzen Home-Gesten erreichten „passwort“ → „Wischtest“ → „sichtbarkeit“ und beide Nachbarn auf dem Rückweg. Beim Einwischen lag der erste beobachtete private Videoframe bei 3,003 Sekunden der gespeicherten Wiedergabe. Die Aufnahmen zeigen die Zwischenposition der Karte unter der festen Leiste.

Bei „Favoriten“ zeigten sowohl die erste Aufnahme beim Öffnen als auch die erste Aufnahme nach dem Listen-Refresh alle drei Namen. Der Klick auf „passwort“ öffnete in zwei Durchgängen die jeweils auf Home gewählte Darstellung (Mondfoto bzw. laufendes Kometenvideo). Aus dem Favoritendetail waren „sichtbarkeit“ und „Wischtest“ mit je einer Geste erreichbar, ebenso der Rückweg. Am Ende stand der einzige Tab auf Home beim ursprünglichen Mondfoto, „Wischtest“ wieder auf dem Leuchtturmfoto. Diese Beobachtungen gelten für die lokale Desktop-Vorschau.

### Vom Nutzer bestätigter Stand am 10. Dezember 2026

Der Nutzer bestätigte den oben geprüften Stand. Als Referenz gelten die drei erreichbaren Avatare, die Hero-Auswahl pro Avatar beim Öffnen eines Favoriten, die Wiederherstellung beim Refresh sowie das Wischen zum direkten Nachbarn und zurück.

Als verbleibenden visuellen Fehler meldete der Nutzer ein Flackern der rechten Aktionssymbole beim Wischen. Bei „passwort“ beobachtete er es mit Foto und Video, bei „sichtbarkeit“ und „Wischtest“ jeweils mit Video. Die Fotos der beiden öffentlichen Avatare dienen als Vergleich.

#### Befund im offenen Codex-Browser

Im selben lokalen Mitglieds-Tab wurden kurze Wischgesten in beide Richtungen auf Home und nach dem Öffnen eines Favoriten aufgezeichnet. Verglichen wurden die gerenderten Zwischenbilder und das Browserelement der rechten Aktionsleiste.

| Übergang | Beobachtung beim Einrasten |
| --- | --- |
| Zwischen „sichtbarkeit“ und „Wischtest“ | Beim Wechsel des Avatars ersetzt die App das eingebettete Browserelement für Herz, Stern, Kommentar und Teilen an derselben Position. Einzelne Aufnahmen zeigen das Hero-Video und den Titel bereits vollständig, während diese vier Aktionen fehlen. Das Timeline-Symbol und das Profilbild bleiben sichtbar. Auch bei Foto → Foto war die Lücke in einzelnen Aufnahmen nachweisbar. |
| Aus Favoriten zu „passwort“, mit Mondfoto und mit Kometenvideo | In beiden Fällen war das einfahrende Medium bereits sichtbar. Danach erschien kurz die schwarze Zugangsansicht mit Zurückpfeil. Anschließend kehrten Titel und privater Favoritenstern zurück, dann das gewählte Medium. |
| Auf Home von „Wischtest“ zu „passwort“, mit Mondfoto und mit Kometenvideo | Die aufgezeichneten Zwischenbilder zeigten das private Medium beim Einrasten weiter. Die öffentlichen Aktionen wichen dem privaten Favoritenstern. Der schwarze Zwischenzustand aus den Favoriten war in diesen beiden Durchgängen nicht sichtbar. |

Die öffentliche Aktionsleiste erhält einen Widget-Schlüssel pro Avatar und wird beim Wechsel neu erzeugt. Ihr HTML beginnt mit einer verborgenen Leiste. Beim ersten Zeichnen bestimmt der Zustand des neuen Avatars, welche Aktionen sichtbar sind. Diese Logik gilt für beide Medienarten. [Widget-Schlüssel](../../lib/screens/explore_screen.dart) · [Web-Einbettung](../../lib/widgets/community_surface_web.dart) · [HTML der Aktionsleiste](../../assets/community/avatar_panel_v3.html)

Beim Wischen aus Favoriten ersetzt der Feed die aktuelle Avatar-Route. Beim Wechsel zum privaten Avatar übergibt dieser Pfad den bereits sichtbaren Medienframe nicht an die neue Ansicht. Solange ihr Freigabeergebnis aussteht, zeichnet sie die Zugangsansicht. Home kann beim gleichen Wechsel die bereits freigegebene Vorschau übergeben. [Routenwechsel und Vorschauübergabe](../../lib/screens/explore_screen.dart) · [Auswahl zwischen privatem Feed und Zugangsansicht](../../lib/screens/private_avatar_screen.dart)

Die Bildfolge vor der Korrektur zeigt oben das öffentliche Video, in der Mitte das private Foto und unten das private Video. Jede Zeile liest sich von links nach rechts. Sie stammt aus der Avataransicht nach Einstieg über Favoriten. [Aufnahmen vor der Korrektur](referenzen/2026-12-10-aktionssymbole.jpg)

#### Korrektur und Browserabnahme am 10. Dezember 2026

**Einordnung für GO LIVE 0.1.** Die Bildfolge und die Tabelle unten zeigen Build `587079466`. Den privaten Favoritenstern als alleinige Aktion löste noch am selben Tag die gemeinsame Aktionsleiste für freigeschaltete Mitglieder ab. Der abschließende Stand mit Timeline und Zählern ist im [Bedienkatalog zum Release](../../brain/docs/APP_AKTIONEN_EINSTIEG.md#go-live-01) festgehalten.

Die öffentliche Aktionsleiste zeichnet die vorhandenen Symbole direkt mit der Karte. Bisher musste nach dem Avatarwechsel ein neues eingebettetes HTML-Dokument laden. Das Fanclub-Porträt liegt jetzt auch bei gewähltem Video im Medienvorlauf. Für den privaten Stern übernimmt der Feed die bereits bestätigte Favoritenauswahl des aktuellen Kontos.

Öffentliche Videos behalten beim Übergang zum aktiven Player ihr bereits dekodiertes Bild, bis der Player den nächsten Frame zeichnet. Beim Wischen zu „passwort“ übergibt die Favoritenansicht das bereits sichtbare, freigegebene Medium an die neue Route. Diese prüft Sitzung, Avatar, Freigabe und Datei. Sobald nach einem Refresh die benachbarten Favoriten bereitstehen, übernimmt der Pager die aktive Karte samt Player. Damit entfällt der zwischenzeitliche Neuaufbau des laufenden Videos.

| Prüfung im offenen lokalen Mitglieds-Tab, Build `587079466` | Beobachtung |
| --- | --- |
| Home mit drei Videos | Die erste Geste nach dem Refresh führte von „sichtbarkeit“ zu „Wischtest“, die nächste zu „passwort“. Beide Rückschritte erreichten den jeweiligen Nachbarn. Der aktive Player lief nach dem Einrasten weiter. |
| Favoriten mit Foto und Video | Beim Einwischen blieben Mondfoto bzw. Kometenvideo sichtbar. Die öffentlichen Aktionen wechselten direkt zum ausgefüllten privaten Stern. Beim Zurückwischen erschienen die Aktionen und das Porträt des öffentlichen Avatars. |
| Erste Geste nach warmem privatem Refresh | Der Wechsel gelang vom Kometenvideo sowohl zum öffentlichen Foto als auch zum öffentlichen Video. Auch vom Mondfoto gelang der Wechsel zum Bergfoto. |
| Sichtbare Zwischenbilder | Bei 14 kurzen Gesten in beiden Richtungen wurden 982 Browseraufnahmen ausgewertet. In den Aufnahmen blieb die Mitte des Hero-Mediums sichtbar. Bei den öffentlichen Avataren blieben rechts Aktionen und Porträt sichtbar, beim privaten Mitgliedszugriff der ausgewählte Stern. Die Vergleichsbilder zeigen den öffentlichen Videoübergang sowie den Wechsel zum privaten Foto und Video. [Bildfolge nach der Korrektur](referenzen/2026-12-10-aktionssymbole-nachher.jpg) |

Der private Besitzerlink öffnete das Kometenvideo und zeigte es nach warmem Refresh erneut. Der öffentliche Besitzerlink führte zur öffentlichen Videoansicht. Als Gast zeigte der private Direktlink die Anmeldeaufforderung, der öffentliche Direktlink das laufende Ballonvideo. Nach einer neuen Anmeldung kann die erste private Ansicht noch auf die Freigabe und ihr erstes Medium warten. Die Aussage zur durchgehenden Anzeige bezieht sich auf ein bereits sichtbares Medium. Ein Passwortwechsel während einer Geste wurde nicht ausgeführt.

39 gezielte Flutter-Tests und 54 JavaScript-Tests bestanden. Die Web-Releases für den lokalen Emulator, Dev und Prod wurden lokal gebaut. Die visuelle Prüfung fand auf Port 19489 statt. Zum Abschluss waren alle drei ursprünglichen Fotoauswahlen wieder eingestellt und der Mitglieds-Tab stand auf „sichtbarkeit“.

#### Timeline-Objekte bei gültiger Passwortfreigabe am 10. Dezember 2026

Für ein Mitglied mit gültiger Freigabe gelten dieselben Avatar-Aktionen und dieselbe automatische Anzeige eingeplanter Timeline-Objekte wie beim öffentlichen Avatar. Die frühere Abnahme des einzelnen privaten Sterns entsprach dieser Vorgabe nicht.

Der Server schloss private Avatare auch bei gültiger Freigabe von Timeline-Angeboten und Community-Aktionen aus. Zusätzlich konnte beim privaten Einstieg über Favoriten der Timeline-Player fehlen, weil seine Anzeige vom aktiven Eintrag des öffentlichen Feeds abhing. Der Server berücksichtigt jetzt die aktuelle Freigabe. Die freigegebene Avataransicht verwendet den regulären Timeline-Player und die gemeinsamen Aktionen. Im lokalen Vorschauserver wurde außerdem die Timeline-Abfrage mit der echten Emulator-Funktion verbunden. Zuvor gab die Vorschau pauschal eine leere Liste zurück.

Im offenen Codex-Browser auf Port 19489 erschien ein vorübergehend eingeplantes Bild bei „passwort“ automatisch über dem laufenden Kometenvideo und über dem Mondfoto. Beim Antippen öffnete sich das zugehörige Angebot „Timeline-Sichtprüfung“. Nach dem Wechsel in Home, dem Wischen zu „Wischtest“ und dem Zurückwischen war das Bild wieder sichtbar. Die Kommentaransicht ließ sich öffnen. Beim Gast blieb der private Direktlink hinter der Anmeldung. Die Emulator-Tests prüften zusätzlich die Ablehnung nach Passwortwechsel und Sperre.

Das Prüfobjekt und seine Testdaten wurden anschließend entfernt. „passwort“ hatte danach wie zu Beginn keine eingeplanten Objekte. Der Functions-Build, die drei Emulator-Tests und 54 JavaScript-Tests bestanden. Die Web-Releases für die lokale Vorschau, Dev und Prod wurden lokal gebaut.

#### Ballonvideo beim Einrasten am 10. Dezember 2026

Im lokalen Codex-Browser auf Port 19489 ließ sich der sporadische Fehler als angemeldetes Mitglied auf zwei Wegen beobachten. Beim ersten Rückwischen nach einem Home-Refresh auf „Wischtest“ ersetzte Home den bereits sichtbaren Videoplayer von „sichtbarkeit“. Beim Wischen nach einem Klick auf einen Favoriten räumte die Vorschau ihre Videofläche beim Routenwechsel. Bei einem Wechsel war die alte Fläche bereits weg, bevor die neue sichtbar wurde.

Nach Rücknahme der vorherigen Home-Player-Änderung behält Home den Player der einwischenden Karte. Die Favoritenansicht übernimmt die laufende Videofläche beim Einrasten. Bei den aufgezeichneten Wechseln blieben Wiedergabe und Videofläche über die Endposition hinweg erhalten. Geprüft wurden der erste Rückweg nach Home-Refresh, der wiederholte Wechsel zwischen „Wischtest“ und „sichtbarkeit“ sowie der Wechsel von „passwort“ zu „sichtbarkeit“ nach Einstieg über Favoriten. Bei einem anschließenden Refresh auf „sichtbarkeit“ lief das Video ab der zuvor sichtbaren Position weiter. Die Prüfung erfolgte lokal.

#### Herz- und Kommentarzahl beim Einrasten am 10. Dezember 2026

Vor der Korrektur zeigten beide Textfelder beim Wischen zwischen „sichtbarkeit“ und „Wischtest“ kurz leeren Text. Auf Home lagen zwischen der leeren Messung und der erneuten Anzeige je nach Wischrichtung 11 oder 16 ms. Der Feed hält jetzt serverbestätigte Zählerstände der erreichbaren Nachbarn bereit. Beim Einrasten verwendet die Anzeige die beiden Zahlen des Zielavatars, bis seine laufende Abfrage übernimmt.

Im offenen lokalen Codex-Browser wurden als Testmitglied die Wechsel „sichtbarkeit“ ↔ „Wischtest“ und „Wischtest“ ↔ „passwort“ geprüft. Bei den wiederholten Wechseln blieben die beiden Nullen über das Einrasten hinweg sichtbar. Ein separater Darstellungstest prüft unterscheidbare Werte (17/3 und 2/8), eine aktuelle Änderung auf 2/9 und den Rückwechsel.

#### Home-Wischen mit drei Avataren am 10. Dezember 2026

Der Vergleich mit GO LIVE 0.1 (`f14ea421`) ergab dieselbe Gestenerkennung. Im lokalen Codex-Browser wurde auf `127.0.0.1:8080/#/home` der Weg zwischen zwei öffentlichen Karten und einer privaten Besitzerkarte geprüft. Die private Karte ließ sich zusätzlich über ihr Porträt in „Meine Avatare“ öffnen. Beim Rückweg über „Startseite“ war das gewählte Video sichtbar.

Im lokalen Build `4065206021` spielte das Video der privaten Karte beim warmen Wischen von Struppi nach 105 ms bei der gemerkten Position von 2,37 s. Beim Wischen unmittelbar nach einem Refresh war der private Player nach 1,56 s im sichtbaren Bereich. Nach 1,71 s lief das Video. In den früheren Aufnahmen dieses Übergangs war Struppis Foto mit seinem roten Herz und dem Zählerstand 1 zu sehen. Diese Zeiten sind einzelne lokale Beobachtungen.

Bei der privaten Karte blieb beim Umschalten vom Video zum Foto der pausierte Videoframe sichtbar, bis das Foto erschien. In der Gegenrichtung blieb das Foto sichtbar, bis das gewählte Video spielte. Zum Abschluss wurde die Fotoauswahl vom Beginn der Gegenprobe wiederhergestellt.

Auf der öffentlichen Karte mit dem Parkvideo ließ sich das Herz entfernen und wieder setzen. Herz und Zähler zeigten danach wieder den ursprünglichen Stand von einem Like. Im getrennten Gast-Tab auf `localhost:8080/#/explore` spielte das Parkvideo beim Zurückwischen von Struppi bereits während der Bewegung.

36 Flutter-Tests und 71 JavaScript-Tests für diese Abläufe bestanden. Der gesonderte Zugangstest im Firebase-Emulator brach für einen privaten Avatar ohne Passwort bei seiner früheren Erwartung `guest` ab. Der aktuelle Gastgalerie-Zugang antwortet in diesem Fall mit `granted` und dem Merkmal `guest: true`. Ein fremdes Mitgliedskonto und der Passwortwechsel während einer Geste wurden in diesem Durchlauf nicht im Browser geprüft.

#### Wiederherstellung des Home-Wischens aus GO LIVE 0.1

`vertical_media_feed.dart` und `guest_reload_video_web.dart` stimmen bytegenau mit `f14ea421` überein. Home übernimmt beim Einrasten wieder synchron die Zielkarte und ihren bereits sichtbaren privaten Medieninhalt. Das öffentliche Video verwendet das Galerieporträt nicht mehr als Poster. Beim Verlassen merkt sich Home die zuvor angezeigte private Datei auch dann, wenn Flutter ihre Ansicht bereits aus dem Dokument entfernt hat. Die erneute Anzeige ist an Konto, Freigabe und Dateigeneration gebunden.

Im angemeldeten lokalen Browser (Build `640711177`) lief nach dem Wischen von Struppi zu „latex Omi“ das ausgewählte Parkvideo. Beim Zurückwischen zu „lümmelmann“ und sofortigen Neuladen zeigten die aufgenommenen Bilder durchgehend das ausgewählte private Foto. Der erste aufnehmbare Bildschirm nach dem Neuladen kann zeitlich nach dem ersten vom Browser gezeichneten Bild liegen. Auf der privaten Startansicht erschienen die Zähler erst beim Übergang zur interaktiven Karte. Bei Struppi war das Herz beim ersten Rückweg nach dem Neuladen kurz als Umriss zu sehen und wurde anschließend rot.

30 gezielte Flutter-Tests und 72 JavaScript-Tests bestanden. Der Vergleich der beiden wiederhergestellten Dateien und die visuelle Prüfung betrafen den lokalen Build.

#### Gegenprobe mit den drei vorhandenen Avataren im Build 1719268961

Verglichen wurde der Arbeitsstand mit GO LIVE 0.1 vom 10. Dezember (`f14ea421`). Die vertikale Geste und der Web-Player für das wiederaufgenommene Video entsprechen dem Release. Beim Einrasten übernimmt Home die gewählte Karte. Für den privaten Besitzerzugriff kann Home die bereits bestätigte Galerie verwenden, während die Liste der eigenen Avatare noch lädt. Ältere offene Tabs mit einem noch aktiven Medien-Worker aus GO LIVE 0.1 können ihn wiederverwenden. Der private Medienzugriff bleibt an Konto, Freigabe und Dateigeneration gebunden.

Im angemeldeten Browser war „lümmelmann“ unter „Meine Avatare“ als privat gekennzeichnet und über sein Porträt erreichbar. Auf Home zeigte die Aufnahme 311 ms nach Beginn des Wischens von Struppi zu „lümmelmann“ dessen ausgewähltes Video und ein weißes Herz mit 0. Auf der privaten Karte wurde neu geladen. Die erste verfügbare Aufnahme nach 758 ms zeigte wieder das Video. Eine spätere Aufnahme zeigte die fortgeschrittene Wiedergabe. Die Zeit bis zur ersten Aufnahme erlaubt keine Aussage über jeden früheren Frame. Beim anschließenden Wischen zu „latex Omi“ über Struppi war auf der ersten aufgenommenen Zielkarte das ausgewählte Parkvideo zu sehen.

Beim vorangegangenen Test zeigte Struppi auf dem ersten Rückweg nach einem privaten Refresh kurz ein leeres Herz bei einem Zählerstand von 1. Das Vorladen beruhte auf dem gemeinsamen Zähler. Home lädt jetzt für die Karten im Wischbereich auch das persönliche Herz des angemeldeten Kontos aus dessen eigenem Firestore-Dokument. Bei drei Avataren umfasst dieser Bereich alle drei. In der Gegenprobe erschien Struppi mit rotem Herz und 1. Das Herz bei „latex Omi“ ließ sich entfernen und wieder setzen. Der bestätigte Zähler wechselte von 1 auf 0 und zurück auf 1. Dabei trat keine Pending-Fehlermeldung auf.

62 aktuelle Flutter-Tests und 91 aktuelle JavaScript-Tests bestanden. Von 68 separat aus dem Release übernommenen JavaScript-Tests bestanden unverändert 66. Zwei isolierte Testumgebungen enthielten die inzwischen verwendete Startfreigabe bzw. den Browser-Aufruf `requestAnimationFrame` nicht. Mit diesen beiden Ergänzungen in der temporären Testumgebung bestanden alle 68 ursprünglichen Prüferwartungen. Die Abnahme erfolgte im lokalen Web-Build.

#### Foto-/Videoschalter auf Home am 11. Dezember 2026

Auf `/#/home` wurde im angemeldeten lokalen Browser der obere Foto-/Videoschalter mit der privaten Besitzerkarte „lümmelmann“ betätigt. Vor der Korrektur im Build `1719268961` war nach 308 ms noch das bisherige Video zu sehen. Nach 859 ms zeigte die Aufnahme das Foto. In Gegenrichtung war nach 293 ms noch das Foto zu sehen und nach 828 ms das Video. Auf der öffentlichen Karte „latex Omi“ zeigten die ersten Aufnahmen beim Wechsel in beiden Richtungen bereits das gewählte Medium.

Die private Galerie hält unter derselben Freigabe neben dem gewählten Medium das Ziel des Schalters bereit. Das verborgene Video pausiert. Erst die Wahl im Vordergrund setzt die für den Refresh gemerkte Datei. Im lokalen Build `2094400729` zeigte bei „lümmelmann“ die erste Aufnahme nach dem Klick das gewählte Foto nach 310 ms bzw. das gewählte Video nach 293 ms. Eine spätere Aufnahme zeigte die laufende Wiedergabe. Die Zeiten geben die Aufnahmezeitpunkte an. Nach dem Wechsel zum Foto und Neuladen war wieder das Foto zu sehen. Anschließend wurde über denselben Schalter die ursprüngliche Videoauswahl wiederhergestellt.

35 Flutter-Tests und 79 JavaScript-Tests für Medienwechsel, Freigabe und Rückkehr bestanden. Der Browsertest verwendete bereits geladene Medien. Die Dauer eines erstmaligen Downloads wurde nicht gemessen.
