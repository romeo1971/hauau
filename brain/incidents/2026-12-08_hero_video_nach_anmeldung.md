# Schwarze Videofläche nach der Anmeldung

**Status am 8. Dezember 2026** · Darstellungsfehler im lokalen Web-Feed bestätigt. Die Anwendung wurde im Rahmen dieser Untersuchung nicht geändert.

## Beobachtung bei Struppi

Das Bildschirmfoto von 14:31:58 Uhr zeigt die Startseite nach der Anmeldung. Name, Beschreibung, Profilminiatur und Bedienelemente sind sichtbar. Das Fotosymbol bietet den Wechsel aus dem Videomodus an. Die gesamte Fläche hinter den Bedienelementen ist schwarz.

Bei der späteren Prüfung desselben Tabs lief Struppis Video. Ohne Neuladen oder Umschalten wurden zwei aufeinanderfolgende Wiedergabepositionen von 2,25 und 9,40 Sekunden beobachtet. Das Videoelement meldete 1080 × 1920 Bildpunkte, ausreichend gepufferte Daten (`readyState = 4`) und keinen aktuellen Medienfehler. Für den Moment des Bildschirmfotos liegt keine Aufzeichnung des Players oder der Netzwerkanfragen vor. Die ursprüngliche Wartezeit und ihr Auslöser bleiben offen.

## Ursache der leeren Anzeige

Die angemeldete Web-Startseite verwendet den Feed mit `memberHome: true`. Die Avatarinformationen und der Umschalter können bereits erscheinen, sobald die Medien des Avatars bekannt sind. Im Videomodus übergibt die Ansicht an beide Player als Ersatzanzeige ein leeres `SizedBox.expand()`. Solange der sichtbare Player kein Bild liefert, scheint der schwarze Seitenhintergrund durch. [Startseite und Feed](../../lib/screens/explore_screen.dart#L474) · [Medienumschalter](../../lib/screens/explore_screen.dart#L1580) · [Ersatzanzeige für beide Player](../../lib/screens/explore_screen.dart#L1807) · [Seitenhintergrund](../../lib/screens/explore_screen.dart#L1984)

Auch die Web-Startvorschau deckt diese Lücke beim ersten Besuch nicht ab. Sie blendet das Avatarfoto im Videomodus aus. Ein gespeichertes Videostandbild setzt unter anderem das passende Konto, den Clip und die passende Inhaltsversion voraus. Fehlt es, bleibt die Vorschau ausgeblendet, solange der Player noch kein Bild für die aktuelle Position geladen hat. Der Flutter-Web-Player wertet bereits das Browserereignis `loadeddata` als „abspielbar“. An dieser Stelle gibt es keine Bestätigung, dass der Browser das Bild auf der sichtbaren Fläche ausgegeben hat. [Startvorschau](../../web/guest-discovery-start.js#L598) · [Prüfung der gespeicherten Version](../../web/guest-discovery-start.js#L163) · [Bereitschaftsmeldung des Players](../../lib/web/guest_reload_video_web.dart#L87)

## Gezielte Nachstellung

Mit der vorhandenen Anmeldesimulation wurde der Player bei `readyState = 1` gehalten. In diesem Zustand liegen die Metadaten vor, das erste Bild steht noch aus. Der simulierte Anmeldeübergang übernahm den ausgewählten Avatar und denselben vorgeladenen Player. Der Player hatte kein Vorschaubild. In einem zweiten Durchlauf mit der angemeldeten Startvorschau und bekanntem Avatarfoto waren bei diesem Zustand sowohl Foto als auch Vorschauebene ausgeblendet. Erst nach dem simulierten `loadeddata` wurde die Vorschauebene sichtbar. Damit lässt sich die Anzeigelücke auch bei erfolgreicher Wiederverwendung des Players auslösen. Diese Nachstellung liefert keine Zeitmessung des ursprünglichen Google-Logins. [Verwendete Simulation](../../test/guest_share_return.cjs#L56)

## Abnahme einer Korrektur

Nach der Anmeldung mit ausgewähltem Videomodus und absichtlich verzögertem ersten Videobild muss Struppi bereits sichtbar sein. Ein zum Avatar gehörendes Vorschaubild soll so lange stehen bleiben, bis im sichtbaren Player das erste Videobild erscheint. Der Übergang muss auch mit bereits vorgeladenem Video funktionieren. Über die normale Oberfläche sind anschließend der Wechsel zu Fotos, zurück zum Video und ein Neuladen im Videomodus zu prüfen.
