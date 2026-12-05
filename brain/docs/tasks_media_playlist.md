# Media-Galerie, Playlists und Shared Moments – Aufgabenliste

Ziel: Für jeden Avatar eine Medien-Galerie, planbare Playlists und eine an den Chat angebundene Anzeige mit Nutzerentscheidung. Entscheidungen werden dauerhaft in „Shared Moments“ gespeichert.

## Architektur grob
- Firestore Collections:
  - `avatars/{avatarId}/media/{mediaId}`: Metadaten für Bild/Video (url, type, created_at, width, height, duration, owner_user_id)
  - `avatars/{avatarId}/playlists/{playlistId}`: name, schedule (daily|weekly|monthly|date|events), rules, items_order
  - `avatars/{avatarId}/playlistItems/{itemId}` (oder Subcollection von playlists): media_ref, show_at_offset_sec, created_at
  - `users/{userId}/avatars/{avatarId}/sharedMoments/{momentId}`: media_ref, decision (shown|rejected), decided_at
- Storage: Uploads wie bisher über Firebase Storage; URLs werden in `media` hinterlegt.
- Backend: keine Pflicht, Anzeige-/Entscheidungslogik läuft im Client; optional Endpoint für serverseitige Validierung.

## Datenmodell (Dart – geplant)
- `AvatarMedia { id, avatarId, type: image|video, url, thumbUrl?, durationMs?, createdAt }`
- `Playlist { id, avatarId, name, schedule: { kind, time?, daysOfWeek?, date?, events[] }, items: [PlaylistItemRef] }`
- `PlaylistItem { id, mediaId, offsetSec, order }`
- `SharedMoment { id, userId, avatarId, mediaId, decision, decidedAt }`

## Screens/Flows
1) `media_gallery_screen`:
   - Upload (Bild/Video) + Crop bei Bildern
   - Mehrfachauswahl, Löschen
   - Auswahl für Playlist (Popup)
2) Playlist-Management:
   - Liste, Neue Playlist, Items hinzufügen (aus Galerie), Reorder (Drag & Drop), Offset je Item
   - Scheduler: täglich/wöchentlich/monatlich/spezifisches Datum/Event-Tage (Geburtstag, Weihnachten etc.)
3) Chat-Overlay:
   - Scheduler prüft, welche Items fällig sind (Schedule + Item-Offsets), zeigt Item verpixelt
   - Buttons: Anzeigen/Ablehnen; bei Anzeigen max. 45s sichtbar, dann fade out
   - Entscheidung → `sharedMoments` persistieren
4) `shared_moments_screen`:
   - Alle Items der Playlist, markiert als gesehen/abgelehnt; abgelehnte dauerhaft verpixelt, Anzeige on-demand möglich

## Akzeptanzkriterien
- Galerie: Upload, Crop, Anzeige, Auswahl für Playlist funktioniert stabil.
- Playlist: Erstellen, Hinzufügen, Reordering, Offsets, Scheduler speichern und laden.
- Chat: Overlay triggert korrekt nach Scheduler/Offsets; Entscheidungen werden persistiert.
- Shared Moments: Übersicht mit Status; abgelehnte Inhalte weiterhin verpixelt.
- Lokalisierungsschlüssel vorhanden; Fehlerbehandlung und Loading-States vorhanden.

## Folgearbeiten
- Die geöffnete Chatansicht prüft die vom Owner eingestellten Einblendezeiten der Playlist. Eine Verlagerung auf den Server ist für die vereinbarte Ausspielung nicht erforderlich.
- Offene technische Prüfung der normalen Playlist: Reihenfolge mehrerer verschobener Medien nach dem erneuten Öffnen sowie Anzeige eines Mediums zum eingestellten Zeitpunkt im Chat.

## Kennzeichnung und Rechte je Medium

- [x] Der Verkäufer kann Bilder, Videos, Audio und Dokumente beim Galerie-Upload als „Parental Advisory – Explicit Content“ markieren und die Kennzeichnung später je Datei ändern.
- [x] Unter „Rechte am Medium“ erklärt der Verkäufer, ob das Werk bei einer Verwertungsgesellschaft gemeldet ist. Für das Verkaufsgebiet wählt er „Weltweit“ oder einzelne Länder. Bei einer bestätigten Nein-Antwort und eingeräumten Rechten beträgt der Gesellschaftsabzug 0,00 €. Bei Anmeldung erfasst der Verkäufer Gesellschaften, Lizenzgebiet, Werkreferenz und gegebenenfalls Nachweis. Alte Direktrechte ohne diese Angabe erfordern vor dem nächsten Verkauf eine ausdrückliche Bestätigung.
- [x] Der Hauptadmin pflegt vereinbarte Tarife je Gesellschaft, Einzel-Downloadart und Land mit Gültigkeit, Vertragsreferenz, Festbetrag, Prozentanteil auf Netto- oder Bruttobasis und Mindestbetrag. Für individuell vereinbarte Gesellschaftsabzüge bestätigt der Verkäufer die entsprechende Fassung der Verkaufsbedingungen einmalig. Für einen neuen Kauf müssen die zuständigen Gesellschaften dasselbe Rechnungsland abdecken. Die bei Checkout-Beginn gespeicherten Konditionen bestimmen die Verkäuferabrechnung und die Beträge je Gesellschaft im Monatsbericht. Für vom eingerichteten GEMA-Vertrag gedeckte Downloads in Deutschland bleibt VR-OD 7 verfügbar.

## GHOST und Circles

- [x] Ghost Credits werden für das Konto des Fans **pro Avatar** geführt. Jede Einlösung hat **0,00 €** Kaufbetrag, Verkäufererlös und Hauau-Provision. Der Owner entscheidet über einlösbare Medien. Ein Guthaben bei Avatar A kann nur dort ausgegeben werden. Eindeutig belegte Altguthaben lassen sich anhand der vorhandenen Buchungen zuordnen. Widersprüchliche Altbestände bleiben zur Prüfung erhalten.
- [x] **Meine Favoriten** zeigt bei positivem Guthaben den Betrag mit kleinem Label „Ghost Credits“. Der Tab oben rechts zeigt Avatare mit Guthaben und Avatarbild, zuerst die Favoriten, danach die übrigen Avatare.
- [x] Beim Teilen eines öffentlichen Avatars durch ein angemeldetes Konto enthält der Link eine Kennung. Beim ersten Öffnen bekommt der Absender **5 Ghost Credits bei diesem Avatar**. Gäste können direkt über WhatsApp öffnen. Für Gäste zählt ein Browser je Avatar einmal. Neue Geräte und gelöschte Browserdaten können erneut zählen. Ein angemeldeter Empfänger wird auch über Geräte hinweg wiedererkannt. Die erste qualifizierte Öffnung bestimmt den Absender. Eigene Öffnungen im erkennbaren selben Konto oder Gastbrowser und Linkvorschauen lösen keine Gutschrift aus.
- [x] Der Owner veröffentlicht den Circle. Das Icon unten gehört zum angezeigten Avatar. Der letzte abgeschlossene Post öffnet den bestehenden Avatar-Chat. Der Textchat benötigt kein LiveKit.
- [x] White Labels sind mit Credits des GHOST-Avatars einlösbar. Erwerber erhalten Titel, Künstler und den offiziellen Download ab dem VÖ-Tag unter **Momente → GHOST REVEAL**.
- [x] Bei Bildern beginnen zehn Sekunden mit der ersten erfolgreichen Anzeige, bei Dokumenten mit dem Öffnen. Danach erscheint „Ghost Credits erhalten“. Erst die bestätigte Gutschrift schaltet den nächsten Post oder beim letzten Post den bestehenden Avatar-Chat frei. Eine Rückkehr setzt die laufende Frist nicht zurück.
- [x] Gibt der Künstler den Geldverkauf frei, verkauft und fakturiert die Cloudriza UG (haftungsbeschränkt) unter der Marke hauau zum vereinbarten Galeriepreis. Der Kartencheckout verlangt Sofortlieferungszustimmung und eine erfolgreiche 3-D-Secure-Challenge. Die Brevo-Bestätigung enthält die Vertragsbedingungen und die neutrale Rechnung. Die bestehende Verkaufsabrechnung berücksichtigt Umsatzsteuer, Hauau-Provision, Stripe-Gebühr und gegebenenfalls Musiklizenz. Der Künstlererlös wird ab bestätigter Zahlung 14 Tage vorgemerkt und danach automatisch an das zugeordnete Stripe-Connect-Konto transferiert. Die Bankgutschrift folgt dessen Auszahlungsplan.
- Eine Spendenfunktion ist nicht vorgesehen.

## Timeline-Werbung

- [x] Der laufende Player reserviert nach jedem eigenen Medium einen möglichen Werbeplatz. Die Anzeigen stammen aus dem Pool bezahlter Pakete anderer Owner. Ohne geeignete Anzeige läuft die Playlist weiter. Die Anzeige verwendet die Darstellungsdauer des zugehörigen Timeline-Elements.
- [x] Paket mit 1.000 Einheiten. Eine Sekunde ununterbrochene Sichtbarkeit im Vordergrund ist die Zählschwelle. Automatische Loops, Klicks, parallele Wiederholungen und die Rückkehr aus dem Dialog kosten keine zusätzliche Einheit. Dasselbe Konto zählt je Kampagne einmal über alle Avatare. Gäste zählen je Browser und Kampagne einmal mit aktivierter Gastmessung.
- [x] Buchung auf der bestehenden Owner-Buchungsseite. Preis je 1.000 im Hauptadmin unter „Preise“. Paketpreis und Vertragsfassung werden bei der Buchung festgeschrieben. Das Paket läuft bis zur 1.000. gezählten Einblendung. Nach einer Pause oder einem Entzug der Werberechte kann der Owner mit einem aktuell freigegebenen eigenen Track fortfahren. Restkontingent, bereits erreichte Zuschauer und Paketpreis bleiben erhalten.
- [x] Klick öffnet den Kaufdialog beim besuchten Avatar. Warenkorb und Checkout verwenden die veröffentlichte Angebotsseite und den Verkäufer des beworbenen Mediums. Ghost-Einlösungen bleiben bei 0,00 €.
- [x] Der Startpreis beträgt 15,00 € je 1.000 Einblendungen. Ein im Hauptadmin gespeicherter Tarif hat Vorrang. Bereits gebuchte Pakete behalten ihren Preis.
- [ ] Optionaler Bericht über bestätigte Geldkäufe, die über eine Anzeige zustande kamen, mit Stückzahl und Umsatz je Werbebuchung.

