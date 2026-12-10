# 100% Avatar OK refresh

## 8. Dezember 2026 · Hero-Foto nach einer Pause

Die Messung in diesem Abschnitt erfasste das richtige Galeriefoto als verkleinerte Vorschau. Die spätere Prüfung der Originalauflösung und der heutige Stand der Avatarliste stehen im [Tagesprotokoll vom 8. Dezember](2026-12-08_hauau_fehler_und_pruefstand.md).

Beim angemeldeten Refresh kannte die App die URL des zuletzt sichtbaren Galeriefotos. Eine vorbereitete Vorschau für die einzelnen Galeriefotos verwendete bisher nur der Gast-Feed. Beim direkten Aufruf eines Avatars mit Video konnte außerdem die Suche nach lokalen Videodaten die Übergabe der bestätigten Fotoseite verzögern. Der gespeicherte Wiedergabestand ist für 48 Stunden gültig.

Die angemeldete Galerie verwendet beim Vorladen und Anzeigen dieselbe Bildquelle. Beim Neuladen dekodiert die Startansicht das zuletzt gewählte Foto, während der Feed seine öffentliche Version bestätigt. Sobald die Bestätigung vorliegt, kann die Startansicht das Foto zeichnen. Der Test für einen Versionswechsel prüft, dass die alte Vorschau verworfen wird.

**Lokaler Browsertest mit Struppi.** Der angemeldete Tab blieb 10 Minuten und 38 Sekunden ohne Bedienung. Beim anschließenden Refresh meldete der Browser den ersten Bildaufbau und die Darstellung des Hero-Fotos jeweils bei 96 ms ab Navigationsbeginn. Die Bildquelle entsprach der letzten Auswahl vor dem Refresh. Screenshots unmittelbar davor und während des Starts zeigten dasselbe Motiv. Beim direkten Wiederholen vor der Pause lag der erste Bildaufbau bei 68 ms. Die Messung gilt für den offenen Tab mit warmem Cache.

## Gültige Referenz · 4. Dezember 2026 · `release-1482872328`

**Vom Nutzer im angemeldeten Browser bestätigt: „OK der refresh GEHT jetzt wieder“.** Diese Freigabe gilt für die lokale Vorschau mit Struppi. Für die Wiederherstellung des heutigen Endstands gilt diese Buildkennung. Die älteren Kennungen weiter unten beschreiben die Vorgeschichte.

**Gesichert im Hauau-Projekt.** Das Webarchiv enthält die 235 ausgelieferten Dateien der geprüften Dev-Vorschau, einschließlich JavaScript, Flutter-Bootstrap, Medien und Schriften. Das Quellarchiv enthält 407 Dateien des Flutter-Webfrontends, darunter `lib/`, `web/`, die verwendeten App-Assets, Paket-Lockdatei, Release-Skripte und die gezielten Regressionstests. Beide Archive wurden in leere Ordner entpackt und Datei für Datei mit ihren Originalen verglichen. Zusätzlich wurden alle 235 Webdateien mit der laufenden Vorschau auf Port 19471 abgeglichen. Die Sicherung liegt lokal im Projekt. [Lauffähiger Dev-Webbuild](referenzen/avatar-refresh-1482872328/web-dev.zip) · [Quellstand](referenzen/avatar-refresh-1482872328/quellstand.zip) · [Prüfsummen der Archive und Dateilisten](referenzen/avatar-refresh-1482872328/SHA256SUMS)

### Was den bestätigten Refresh trägt

| Fehlerbild | Nachgewiesene Ursache | Verhalten der Referenz |
|---|---|---|
| Nach einem Buildwechsel verschwand das Bild oder Struppi begann bei Sekunde null. | Der alte Schlüssel enthielt die App-Buildnummer. Das neue Dokument fand die beim Verlassen gespeicherte Position unter seinem eigenen Schlüssel nicht. Auch die Identität des Workers wechselte mit dem Build. | `avatar-playback-v1.js` speichert Auswahl, Modus und Zeit für Projekt, Ansicht und Anmeldung mit 48 Stunden Gültigkeit. Der Start übernimmt auch passende Einträge des vorherigen Builds. Ein noch laufender alter Worker kann den ersten Übergang bedienen und den neuen Worker mit dem bestätigten Clip versorgen. Die öffentliche Revision und die Videoquelle müssen passen. |
| Die Zeit stimmte, aber das Video wirkte beim Refresh eingefroren. | Der direkte Avatar durfte ein gespeichertes Standbild als Poster zeichnen. Die bisherige Vorladung des laufenden Decoders war auf die angemeldete Startseite begrenzt. | Bei einem Video-Refresh zeigt die Startansicht den abspielenden Decoder. Der direkte Avatar verwendet beim Refresh kein gespeichertes Foto oder Videostandbild. Beim Verlassen zählt die tatsächliche Medienzeit. Bei unmittelbar fortgesetzter Wiedergabe wird der kurze Zeitversatz berücksichtigt, nach längerer Abwesenheit die gespeicherte Position. Innerhalb des neuen Dokuments übernimmt Flutter genau dieses laufende Videoelement. |
| Nach längerer Pause lag nur die Position im Cache. | Ein beendeter Worker verlor seine Videobytes. Bei einem Einstieg mit bereits gespeicherter Position übersprang der Service Worker teilweise die Range-Anfragen des Players beim Befüllen des Caches. | Vollständig empfangene, speicherbare öffentliche Clips bis 50 MiB liegen 48 Stunden in IndexedDB. Schlüssel sind Projekt, Anmeldung, Avatar, öffentliche Revision und Video-URL. Der Service Worker belässt die angeforderten Bytebereiche beim Player und kann die vollständige Datei aus den Antworten zusammensetzen. Der neue Worker prüft die Veröffentlichung vor der sichtbaren Wiedergabe. |
| Beim ersten Klick auf „Favoriten“ erschien zunächst eine leere Fläche. | Nach direktem Avatar-Refresh fehlte der Favoritenansicht die bereits bestätigte Karte aus der Detailansicht. Sie kannte nur den Reader der Startseite und löste eine zusätzliche Abfrage aus. | Der direkte Avatar übergibt seinen bestätigten Datensatz oder die noch laufende Abfrage derselben Anmeldung an Favoriten. Die Favoritenzuordnung stammt aus dem bestätigten Nutzerprofil. Ein früher Klick auf die HTML-Navigation wird an die zuständige Flutter-Ansicht übergeben. |

Die betroffenen Einstiegspunkte stehen im [Startdokument](../../web/index.html), im [Wiedergabe-Cache](../../web/avatar-playback-v1.js), im [öffentlichen Avatarstart](../../web/guest-discovery-start.js), im [Feed-Worker](../../web/guest-discovery-worker.js), im [Service Worker für Medien](../../web/hero-media-worker.js) und in der [Favoritenansicht](../../lib/screens/favorites_screen.dart). Der [Favoriten-Test](../../test/public_avatar_pages_test.dart) hält die erwartete Karte bereits im ersten Flutter-Frame fest.

### Browserbeleg für genau diese Freigabe

- **Angemeldet, echtes Struppi-Video im Codex-Browser.** Bei drei warmen Refreshs auf `/#/feed/<id>` vergingen vom letzten präsentierten Bild bis zum ersten Bild mit anderer Medienzeit 96, 161 und 133 ms. Die Übergabe an Flutter lag bei 33, 67 und 33 ms. Der erste Klick von diesem Avatar auf „Favoriten“ zeigte Struppis Karte mit Bild und Stern.
- **Wechsel vom unmittelbar vorherigen installierten Stand `release-419199421`.** Im lokalen Chromium-Browsertest mit 30-fps-Clip lief die angemeldete Startseite von 6,200 über 6,233 auf 6,267 Sekunden weiter. Der direkte Avatar lief von 6,067 über 6,100 auf 6,133 Sekunden weiter. Nach dem Wechsel mit bereits gepuffertem Altvideo war auch die dauerhafte Kopie vorhanden. Bei einem Alteintrag mit ausschließlich gespeicherter Position konnte der direkte Avatar den Film einmal erneut anfordern. In einem solchen Lauf war die dauerhafte Kopie erst beim folgenden Refresh vollständig.
- **Rückkehr nach 24 Stunden und einer Minute.** Der Test stellte die Browser- und Worker-Uhr vor und startete den Feed-Worker tatsächlich neu. Bei vollständig gespeichertem Clip lieferte IndexedDB auf Startseite und direkter Avatarroute jeweils die 2.249.284 Videobytes. Beide Wege setzten die Wiedergabe mit **null neuen Video-Netzanfragen** fort. Die sichtbare Freigabe stammt aus der lokalen Vorschau. Für diese Referenz wurde kein Hosting-Deploy durchgeführt.

### Bei einer späteren Regression

1. **Zuerst die Referenz vergleichen.** Im Projektstamm zeigt `shasum -a 256 -c docs/audits/referenzen/avatar-refresh-1482872328/quellstand.sha256` die abweichenden Quelldateien. Für den betroffenen Ablauf mit der Tabelle oben beginnen. Eine Abweichung in einer anderen Funktion kann eine gewollte spätere Änderung sein.
2. **Den bereits abgenommenen Webbuild 1:1 zurückholen.** Die folgenden Befehle prüfen die Archive und entpacken das fertige Webverzeichnis sowie die passenden Quellen in einen neuen Ordner. Der Projekt-Arbeitsstand wird dabei nicht überschrieben. Das entpackte `web-dev` enthält die gebaute Dev-Konfiguration.

   ```sh
   cd /Users/hhsw/Desktop/hauau/hauau/docs/audits/referenzen/avatar-refresh-1482872328 &&
   shasum -a 256 -c SHA256SUMS &&
   referenzordner="$(mktemp -d)" &&
   unzip -q web-dev.zip -d "$referenzordner/web-dev" &&
   unzip -q quellstand.zip -d "$referenzordner/quellstand" &&
   printf 'Wiederhergestellt in %s\n' "$referenzordner"
   ```

3. **Im weiterentwickelten Projekt gezielt reparieren.** Die abweichende Funktion mit der entpackten Quelle vergleichen und nur den betroffenen Wiedergabe- oder Favoritenpfad zurückführen. Beim Video zählen das erste *bewegte* Bild, seine Medienzeit und die Übergabe an Flutter. Bei Favoriten zählt der erste Klick nach einem direkten Avatar-Refresh. Der bekannte gute Stand bleibt als Archiv erhalten.

## Frühere Abnahmen und technische Vorgeschichte

**Abnahme vom 4. Dezember 2026.** Der Nutzer bestätigte den sichtbaren Stand mit „sieht jetzt sehr gut aus“. Die Referenz ist der öffentliche Avatar „Struppi“ im angemeldeten Codex-Browser, lokal auf Port 19471, Release `release-2503655694`. Als Vergleich für den gewünschten Eindruck diente **Teilen → WhatsApp → Zurück**. Beim Refresh mit gültigem Cache sollen Avatar, Text und Bedienelemente sofort vertraut aussehen und das Hero-Video an der zuletzt gesehenen Stelle weiterlaufen.

## Warum der Refresh sichtbar sprang

| Was zu sehen war | Ursache | Was den bestätigten Stand ermöglicht |
|---|---|---|
| Das Video war schon da, die Bedienelemente verschwanden kurz oder erschienen später. Das wirkte wie ein zweiter Player. | Bei der Übergabe des Videos blendete der Startcode die gesamte HTML-Startansicht aus. Das Video konnte bereits bereit sein, während die Zielplätze für die Bedienelemente noch kein Layout hatten. | Das Video wechselt als vorhandenes Element in die Flutter-Ansicht. Die Bedienelemente übernehmen ihre Plätze, sobald die Übergabe freigegeben ist und der jeweilige Zielplatz eine messbare Höhe hat. |
| Fotos, Suche und Warenkorb versetzten sich leicht. Rechts bewegten sich Aktionen und rundes Avatarbild, wenn ein Symbol fehlte. | HTML und Flutter zeichneten die obere Leiste mit leicht verschiedenen Maßen. Rechts konnte ein ausgeblendeter Eintrag seinen Platz verlieren. Das Community-Panel erzeugte bei Zustandsänderungen Schaltflächen erneut. | Flutter übernimmt die vorhandene obere Leiste. Oben hat jede Aktion eine feste Spalte, rechts hat jede Aktion eine feste Zeile. Ein fehlendes Symbol lässt seinen Platz unsichtbar und unbedienbar frei. Zähler, Farbe und Auswahl ändern sich am bestehenden Element. Auch das bereits dekodierte Avatarbild wird übernommen. |
| Der Text am unteren Bildrand wechselte beim Aufbau Schriftgröße, Umbruch oder Position. | Ein früh gezeichneter Text und seine spätere Darstellung durch Flutter konnten unterschiedlich umbrechen. Startskript und Flutter forderten außerdem dieselbe HTML-Datei für das Panel separat an. | Die Startansicht verwendet für Name und Beschreibung dasselbe Beschriftungselement mit derselben Schrift und Zeilenberechnung. Flutter übernimmt dieses Element. Beschriftung und rechte Leiste beziehen ihr Panel-Dokument aus einer gemeinsamen Anfrage pro Release und Seitenaufruf. |
| Der schwarze Navigationsbalken schien beim Start über die ganze Fensterbreite zu reichen. | Der Balken selbst war bereits auf die Avatarbreite begrenzt. Die Fläche mit dem Farbverlauf endete jedoch 64 Pixel über dem Fensterrand. Neben dem Balken wurde dadurch der schwarze Seitenhintergrund sichtbar. | Der Verlauf reicht vom ersten Bild bis zum unteren Fensterrand. Nur der Avatarinhalt gibt die Höhe der Navigation einschließlich des unteren Geräteabstands frei. Die farbigen Seitenränder bleiben auch während der Übergabe sichtbar. |

## Wie das Video seine Stelle wiederfindet

Beim Verlassen merkt sich die App Avatar, Medienquelle, Bild- oder Videomodus und die tatsächliche Abspielzeit (`currentTime`). Wenn verfügbar, sichert sie im selben Tab auch das zuletzt sichtbare Videobild. Beim Wiederöffnen prüft sie, ob Avatar, Konto, Release, Medienquelle und öffentliche Revision zum gespeicherten Zustand passen. Ein passendes Bild kann die Wartezeit bis zum ersten dekodierten Videobild überbrücken. Sobald die Metadaten verfügbar sind, setzt die App die gespeicherte Zeit am Player. Innerhalb des neu geladenen Dokuments übernimmt Flutter anschließend dasselbe Videoelement. Bei einem frischen Worker kann die Bestätigung der öffentlichen Revision erneut Zeit beanspruchen.

**Einstiegspunkte im Code.** Cache und Wiedergabeposition liegen in `saveVisibleMedia`, `restoredMedia` und `preparePlayer`. Die sichtbare Übergabe steuern `_present`, `handoffAvatarStart` und `onAvatarSlotReady`. [Start und Cache](../../web/guest-discovery-start.js) · [Videoübergabe](../../lib/web/guest_reload_video_web.dart) · [Zeitpunkt der Übergabe](../../lib/web/avatar_start_slot_web.dart)

**Einstiegspunkte fürs Layout.** `#home-start[data-public-avatar]` steuert den Hintergrund. `[data-avatar-tools]` und `[data-start-rail]` legen die Plätze der Symbole fest. `drawRail()` aktualisiert die vorhandenen Schaltflächen. [Startlayout](../../web/index.html) · [Obere Leiste](../../lib/web/avatar_toolbar_web.dart) · [Rechte Leiste und Beschriftung](../../assets/community/avatar_panel_v3.html) · [Übernahme von Panel und Avatarbild](../../lib/widgets/community_surface_web.dart)

## Woran sich dieser Stand wiedererkennen lässt

- Bei **520 CSS-Pixeln** Fensterbreite war die Navigation vom ersten gemessenen Bild an **430 Pixel** breit. Links und rechts blieben bis unten jeweils **45 Pixel** Verlauf sichtbar. Bei **375 Pixeln** schloss die Navigation bündig mit der 375 Pixel breiten Avataransicht ab.
- In **vier aufeinanderfolgenden warmen Refreshs** betrug die gemessene Positionsänderung für Fotos, Suche und Warenkorb **0 CSS-Pixel**. Auch Herz, Favorit, Kommentare, Teilen und Porträt lagen vor und nach der Übergabe an denselben Koordinaten. Die rechte Leiste war bei der Übergabe für ein einzelnes Messbild nicht erfassbar.
- Pro gemessenem Refresh wurde das Community-Panel **einmal** angefordert. Startansicht und Flutter verwendeten innerhalb des Seitenaufrufs **dasselbe Videoelement**. Im separaten Versuch mit wechselnder Anmeldung, Sichtbarkeit und Zählerständen blieben die Symbolplätze erhalten.
- Zur Kontrolle nach einer späteren Änderung denselben Avatar mit laufendem Video öffnen, die Abspielstelle merken und mehrmals im selben Tab neu laden, auch nach einer Pause. Den **ersten sichtbaren Frame und den Übergang** mit dem fertigen Bild und dem WhatsApp-Rückweg vergleichen. Dabei besonders auf Beschriftung, Porträt, leere Symbolplätze und die beiden unteren Ecken achten.

**Identität des geprüften Builds.** SHA-256 von `main.dart.js` ist `51769e9a8a061453a1b233a63c6e825065fdf918bef8aa56f6191614124825ba`. SHA-256 der ausgelieferten `index.html` ist `c984ab212d7169d79ede5c53e2ef1e71627645beec1030f5dc95ec84d45bd03a`.

**Prüfung der Wiederherstellbarkeit am 4. Dezember.** Im lokalen Buildordner `/private/tmp/hauau-avatar-fixed-slots-final-20261204` stimmen beide Dateien mit diesen Prüfsummen überein. Das belegt den ausgelieferten Stand dieser Dateien. Ein dauerhaftes, vollständiges Quellcodearchiv einschließlich der späteren Menü- und Buttonkorrekturen ist mit diesem Befund nicht nachgewiesen.

Die Sichtabnahme gilt für den lokalen öffentlichen Avatar. Der frühere Prüflauf dokumentiert separat die Videoposition mit frischem Worker, den privaten Avatar-Chat mit simulierter Anmeldung sowie Profil und Verkäuferdialog. Dev und Prod waren außerhalb dieser lokalen Abnahme. [Früherer Prüfbericht](waechterlauf_2026-12-04_avatar_chat_profil_verkaeufer.md)

## Angemeldete Startseite auf `/` beim Neuladen

Der ursprüngliche Sichttest öffnete Struppi über `/#/feed/<id>`. Die fünf späteren Aufnahmen zeigen die angemeldete Startseite auf `/`. Dort wartete die Ansicht auf Rolle und Avatarverzeichnis. Bis zur Übergabe der Videoquelle zeichnete sie nacheinander einen Spinner, „Wird geladen …“ und einen grauen Avatarplatzhalter. Die Gastansicht „Avatare entdecken“ hat die Adresse `/#/explore`.

Im lokalen Build `release-1747929217` verwendet auch die angemeldete Startseite die vorhandene HTML-Startansicht. Sie übernimmt die gewählte Karte aus dem geordneten öffentlichen Verzeichnis, die Medienwahl, die Abspielstelle und das Porträt für diese Anmeldung. Flutter übernimmt das laufende Videoelement. Eine neue Anmeldung oder eine geänderte öffentliche Revision verwirft die alte Abspielstelle.

Beim warmen Refresh auf `/` im angemeldeten In-App-Browser lief Struppis Video vor dem Neuladen bei **11,412 s** und bei der ersten Messung danach bei **11,427 s**. Die erste Aufnahme zeigte die Videoszene mit Beschriftung, Porträt und Navigation. Herz und Favoritenstern erhielten ihre persönliche Farbe nach der Bestätigung der Sitzung. Die Navigation maß 430 CSS-Pixel. In einem zweiten Test mit lokalem Testkonto und MP4 übernahm Flutter dasselbe verbundene Videoelement. Die gemessene Abspielzeit stieg dabei von 2,405 auf 2,918 und 3,180 Sekunden. Diese Messungen betreffen einen gültigen Cache.

### Favoriten aus der angemeldeten Startseite öffnen

Im lokalen Folgebuild `release-3866298555` liest die Favoritenliste die bestätigten Favoriten-IDs derselben Anmeldung und nutzt die dazu passenden, bereits geladenen öffentlichen Karten aus dem Feed. Zuvor startete die Ansicht eine eigene Profilabfrage auch für den gerade sichtbaren Avatar. Eine erneute Meldung derselben Anmeldung konnte das Ergebnis außerdem zurücksetzen. Beim Zurückgehen blieb die verlassene Avatarroute bis zum Ende ihres 300-ms-Übergangs über der Liste. Beim Öffnen aus Favoriten endet dieser Übergang jetzt sofort.

Im angemeldeten In-App-Browser war Struppis Karte mit Name, Porträt und Stern beim ersten Antippen von „Favoriten“ bereits in der ersten Aufnahme sichtbar. Dasselbe galt nach der Rückkehr über „Favoriten“ und über Browser-Zurück. Im Widgettest ergaben drei Wiederöffnungen mit zwei bereits geladenen Karten null zusätzliche Einzelabfragen. Bei einem weiteren, noch fehlenden Favoriten blieb die vorhandene Karte sichtbar, während Hauau nur den fehlenden Eintrag abfragte. [Favoritenliste](../../lib/screens/favorites_screen.dart) · [Rückweg](../../lib/screens/deferred_avatar_chat.dart)

Im selben Folgebuild wurde auch der warme Refresh der angemeldeten Startseite auf `/` wiederholt. Unmittelbar vorher spielte Struppis Video bei 5,313 s. Die erste Aufnahme danach enthielt das Video bei 5,377 s, den Text, das runde Porträt und die Navigation.

Ein Chromium-Vergleich mit lokalem Testkonto, Auth-/Firestore-Emulator und simuliertem öffentlichen Mediendatensatz zählte die Anfragen. Vorher und nachher öffnete der Test den Favoriten dreimal, kehrte zweimal über die untere Navigation und einmal über Browser-Zurück wieder und tippte den bereits aktiven Tab erneut an. Beide Builds behielten dasselbe Dokument. Vor der Korrektur gab es eine zusätzliche öffentliche Einzelabfrage für den bekannten Avatar, danach null. Die zwei Video-Range-Anfragen je Durchlauf umfassen auch die Startseite und das Abspielen des Videos.

### Sichtbare Videopause beim angemeldeten Browser-Refresh

Der Vergleich von zwei Abspielpositionen im vorigen Test erfasste die Dauer eines stehen gebliebenen Bilds nicht. Bei Struppi auf `/#/home` erzeugte der bisherige Webstart beim Verlassen ein Standbild und konnte es beim nächsten Laden erneut zeigen. Der Decoder suchte die zuletzt gespeicherte Position und startete parallel zu Flutter. Beim Dokumentwechsel konnte daher dieselbe Videoszene mehrere Bildintervalle lang stehen bleiben.

Im lokalen Build `release-419199421` hält der Feed-Worker die bereits geladenen Bytes des gewählten Videos unter einer lokalen Blob-Adresse bereit. Beim warmen Refresh lädt das neue Dokument daraus den Decoder vor. Er berücksichtigt beim Positionieren die Zeit seit dem Verlassen des laufenden Videos. Die Anzeige wartet auf die Bestätigung von Avatar, Quelle und öffentlicher Revision. Beim ersten Videostart bekommt der Decoder kurz Vorrang vor der Flutter-Initialisierung. Flutter übernimmt das laufende Videoelement. Bei Änderungen am Avatar oder an seiner Veröffentlichung gibt der Worker die alte Blob-Adresse frei.

Gemessen wurde der Abstand vom letzten präsentierten Bild des alten Dokuments bis zum ersten Bild des neuen Dokuments mit **anderer Medienzeit**. In der lokalen Vorschau mit Struppi, bestehender Anmeldung und fünf Browser-Refreshs je Stand sank der Median von **250 auf 152 ms**. Die fünf Werte des neuen Stands waren 152, 162, 132, 160 und 53 ms. Das erste präsentierte Bild war in allen fünf Läufen bereits ein anderes. Beim Wechsel vom HTML-Startbildschirm zu Flutter lagen die Bildabstände bei 33–34 ms.

Im separaten Chromium-Test mit lokalem Testkonto, 30-fps-Testclip und echtem Feed-Worker sank der Median über fünf warme Refreshs von 83,3 auf 44,5 ms. Der höchste Wert im neuen Build war 66,0 ms. Während dieser fünf Refreshs gab es keine weitere Medien-Netzanforderung. Beim vollständigen Dokumentwechsel bleibt eine messbare Bildlücke. [Start und Vorladen](../../web/index.html) · [Wiedergabe und Übergabe](../../web/guest-discovery-start.js) · [Worker-Cache](../../web/guest-discovery-worker.js)

## Nachtrag · Favoriten → Avatar mit gewähltem Hero-Video

**Lokaler Folgebuild `release-1481139099`, 4. Dezember 2026.** Beim Tippen auf den Listeneintrag öffnet Flutter den öffentlichen Avatar innerhalb der laufenden App. Dieser Weg durchläuft die HTML-Startansicht eines Browser-Refreshs nicht. Während die Video-Adresse ermittelt wurde und während der Player seinen ersten Frame vorbereitete, konnte die Avataransicht das großflächige Hero-Foto zeichnen. Das kleine Porträt in der Favoritenliste hatte damit nichts zu tun.

Beim Öffnen bereitet die App den vorhandenen Videoplayer jetzt vor, sobald die öffentliche Karte samt Videoquelle bestätigt ist. Für den Videomodus entfällt das Hero-Foto in beiden Wartephasen. Liegt ein gespeichertes Bild genau dieses Videos für den passenden Avatar, Revisionsstand und das aktuelle Konto vor, kann der Player dieses Bild sofort zeigen. Fotomodus, Avatare ohne Clip und bestätigte Medienfehler behalten ihre Fotoansicht. [Medienauswahl](../../lib/screens/explore_screen.dart) · [Player und Videostandbild](../../web/guest-discovery-start.js)

Im lokalen Browser wurde Struppi zweimal aus der Favoritenliste geöffnet. Bei der Wiederholung nach laufendem Video zeigte bereits der erste aufgenommene Bildausschnitt die Videoszene. Beim ersten Öffnen aus einer frisch geladenen Favoritenliste war bis zum Video vorübergehend eine dunkle Fläche sichtbar. Anschließend lief ein sichtbarer Player. Auch der normale Browser-Refresh führte wieder zum laufenden Video. Ein Regressionstest prüft die Auswahl mit passendem, fehlendem und veraltetem Videostandbild sowie die Wiederverwendung desselben Players nach einer zweiten Zustandsmeldung. [Regressionstest](../../test/guest_share_return.cjs)

## Nachtrag vom 4. Dezember 2026 · Seitenmenü und Verkäuferdialog

### Warum der Avatartext über dem Seitenmenü lag

In der öffentlichen Avataransicht lagen die gesamte Seite und `CommunityActions` im selben Flutter-`Stack`. Das Seitenmenü und seine Abdunklung gehörten zum `Scaffold` der Seite. Flutter zeichnete danach `CommunityActions` mit Avatarname, Beschreibung und rechter Symbolleiste über die gesamte Seite. So überdeckte die Beschreibung den Menüeintrag „Abmelden“, und die Symbole rechts blieben trotz geöffnetem Menü hell.

Die Avatarseite setzt `CommunityActions` jetzt zusammen mit dem Avatarinhalt in den `body` desselben `Scaffold`, das auch das Seitenmenü öffnet. Damit zeichnet Flutter zuerst den Avatar samt Beschriftung und Symbolen, darüber die Abdunklung und zuletzt das Menü. Bei der lokalen Sichtprüfung mit Struppi blieb „Abmelden“ frei lesbar. Die Symbole rechts waren abgedunkelt. Nach dem Schließen war die vollständige Avatarbeschreibung wieder sichtbar. [Aufbau der Avataransicht](../../lib/screens/explore_screen.dart)

### Weißer Button „Als Verkäufer verbinden“

Der Bestätigungsbutton im Verkäuferdialog der Mediengalerie übernahm den dunklen Hintergrund des Button-Themes. In `MediaRights.ensureSeller` erhält dieser Button jetzt ausdrücklich eine weiße Fläche. Eine `ShaderMask` zeichnet die Beschriftung mit `AppColors.brandAccentGradient` in Pink und Türkis. Bei der lokalen Sichtprüfung wurde der Dialog über „Verkaufsrechte für diese Datei bestätigen“ geöffnet. Der weiße Button mit Verlaufsschrift war sichtbar, und „Abbrechen“ führte zurück zur Mediengalerie. [Verkäuferdialog](../../lib/services/media_rights.dart)

## 7. Dezember 2026 · Direkter Refresh der Favoriten und erster Klick

Für die Prüfung im angemeldeten Browser zuerst die Favoritenliste mit einem vorhandenen Eintrag öffnen. Direkt auf `/#/favorites` neu laden und die Karte antippen, sobald sie erscheint. Name, Porträt und Stern müssen beim warmen Refresh bereits sichtbar sein. Während Flutter startet, öffnet derselbe Tipp die bestätigte öffentliche Avataransicht. Mit Browser-Zurück wieder zur Liste wechseln und denselben Eintrag erneut öffnen. Der Tabwechsel aus der Startseite ist ein eigener Prüffall.

Die Liste übernimmt die zuvor sichtbare Seite beim Neuladen im selben Tab und derselben Anmeldung. Öffentliche Profile werden bei passender bestätigter Verzeichnisrevision wiederverwendet. Private Einträge erhalten ihren Namen erst nach der aktuellen Zugangsprüfung. Beim Öffnen eines öffentlichen Videos übernimmt die Avataransicht den vorbereiteten Player. Die Regressionstests prüfen die Wiederverwendung des Players, den Entzug der Veröffentlichung und die Trennung nach Konto, Anmeldung und Revision. [Browserlogik](../../test/guest_share_return.cjs) · [Sitzungsdaten](../../test/owner_start_session_test.dart)

**Beschriftung.** Beim direkten Favoritenstart lädt Hauau den gewählten Sprachkatalog parallel zur Initialisierung. Die erste Flutter-Ansicht verwendet diesen Katalog. Die frühe Webansicht und die interaktive Karte zeichnen den Namen mit demselben Browser-Schriftstil. Im angemeldeten Codex-Browser stand „Struppi“ vor und nach der Übergabe bei x = 119,5 und y = 87 CSS-Pixeln. Die Textbreite betrug in beiden Ansichten 51,92 CSS-Pixel bei 14 px Plus Jakarta Sans, Gewicht 600. Die beobachteten Navigationsbeschriftungen und die Überschrift waren auf Deutsch.

**Früherer Zwischenstand vom 7. Dezember.** Dieser Stand verwendete beim Refresh ein gespeichertes Videobild und bei der Übergabe an Flutter eine Bildkopie. Das widersprach dem abgenommenen Stand `release-1482872328`. Die erste Aufnahme nach 194 ms erfasste den Übergang zwischen den Dokumenten nur teilweise. Die folgende Messung ersetzt diese Prüfung.

**Erster Tipp während des Ladens.** Beim Verlassen der Liste räumt sie ihre HTML-Startansicht selbst weg. Zuvor konnte sie nach einem frühen Tipp über dem bereits laufenden Avatar stehen bleiben. Im abschließenden lokalen Durchlauf öffnete der erste Tipp auf „Struppi“ direkt nach dem Favoriten-Refresh die sichtbare Avataransicht mit Bild, Beschriftung und Bedienelementen. Beim anschließenden direkten Avatar-Refresh zeigte die erste Aufnahme nach 231 ms diese Elemente erneut. Die Wiedergabe lief anschließend weiter. [Favoritenansicht](../../lib/screens/favorites_screen.dart)

## 7. Dezember 2026 · Bewegtes Bild beim Refresh und Auswahl unter „Meine Avatare“

Beim warmen Refresh einer laufenden öffentlichen Avataransicht stellt Hauau die Videoquelle und die Wiedergabeposition wieder her. Beim Verlassen erstellt der Webstart kein Standbild. Ein älteres gespeichertes Videobild bleibt beim Refresh unbenutzt. Flutter übernimmt das laufende Videoelement direkt. Grundlage ist der [gesicherte Referenzstand](referenzen/avatar-refresh-1482872328/quellstand.zip).

Im angemeldeten lokalen Codex-Browser zeigte der vorherige Stand nach 65–68 ms ein Standbild. Gemessen wurde anschließend vom letzten präsentierten Frame des alten Dokuments bis zum ersten Frame mit veränderter Medienzeit im neuen Dokument. Drei warme Wiederholungen mit der Korrektur ergaben 47, 66 und 125 ms. Beim ersten Laden über die Buildgrenze hinweg waren es 173 ms. Die drei Übergaben an Flutter lagen bei 33–34 ms. Die Frame-Callbacks messen die Präsentation im Browser. Eine lückenlose Ausgabe jedes physischen Bildschirmframes ist damit nicht belegt.

Nach dem Öffnen von „Meine Avatare“ führt das Porträt eines öffentlichen Avatars zur Startseite mit dem gewählten Avatar. Beim Test mit Struppi blieben die Videoquelle und der Fotoumschalter erhalten. Das Home-Symbol war aktiv. Nach einem direkten Refresh der Liste führte der erste Klick ebenfalls zu `#/home`. Browser-Zurück führte wieder zu „Meine Avatare“. Bei einem Avatar außerhalb der geladenen Verzeichnisseite öffnet Hauau seinen gezielten Feed-Eintrag.

Der private Testavatar öffnete sich über sein Porträt mit laufendem Video und aktivem Home-Symbol. Ein direkter Refresh stellte die Vorschau aus dem bestätigten eigenen Avatar wieder her. Geprüft wurde diese Variante mit lokalem Auth- und Firestore-Emulator. Ein zweites angemeldetes Testkonto öffnete dieselbe URL und sah die Passwortabfrage. Das private Video war in diesem Konto nicht sichtbar. Die Rollen- und Zugangsantworten der Cloud Functions waren simuliert. Struppis Veröffentlichung wurde für die Prüfung nicht geändert.
