# 03) Marketplace (hauau) = Credits/Payments + Media-Käufe + Seller Sales

In eurem Code heißt das Feature nicht “sprite”, sondern ist funktional der **Marktplatz**:

- User kauft **Credits** (Stripe)
- User kauft **Media** (Credits oder Stripe)
- User sieht **Transaktionen/Rechnungen**
- Seller sieht **Verkäufe/Einnahmen**

## Owner-Audio und Credits

Begrüßungen, vorbereitete Antworten und Antworten zu Medien haben denselben Starttarif. Pro angefangene 100 Zeichen werden **2 Credits** berechnet. 100 Zeichen kosten 2 Credits, 101 Zeichen kosten 4 Credits. Der Owner sieht den Gesamtpreis vor der Freigabe. Erneutes Abspielen verwendet die gespeicherte Aufnahme. Bei einem bestätigten Erzeugungsfehler wird die Reservierung rückgängig gemacht.

Ein Credit entspricht beim Medienkauf einem Eurocent. Die Startpakete enthalten 100 Credits für 1,25 €, 250 für 2,75 €, 500 für 5,25 €, 1.000 für 10,25 € und 2.500 für 25,25 €. Der Admin verwaltet Paketpreise, Rabatte und den gemeinsamen Audiotarif im Bereich „Preise“. Bestehende Guthaben behalten ihren Medienkaufwert. Speicherabos werden separat behandelt.

## Chat-Sponsoring

Der Admin erstellt einen Buchungslink für einen benannten Partner und einen öffentlichen Avatar. Das Startangebot kostet 3 € netto für 100 Einblendungen. Nach der Zahlung zeigt der Chat „Werbung · Dieser Chat wird heute von [Partner] präsentiert.“ Hauau zählt die sichtbare Anzeige für angemeldete, verifizierte Besucher höchstens einmal pro Konto und Chat innerhalb von 30 Minuten. Aufrufe des Owners, des Käufers und erkennbarer Bots sind ausgenommen. Der Sponsor kann den Lieferstand unter seinem Buchungslink einsehen.

## Kampagnenverwaltung und Freigabe

Die separate Verwaltung liegt unter `/kampagnen-admin.html`. Das verifizierte Konto `struppilog@gmail.com` wird pro Firebase-Projekt bei der ersten Anmeldung im Backend an seine UID gebunden. Nur dieses Konto ernennt weitere Admins. Admins wählen ein bis vier Medien über Suche, Kategorie, Tags oder Zufallsauswahl und erstellen ihre Landingpage mit eigenem Titel, Beschreibung, Akzentfarbe und Layout oder einer gespeicherten Vorlage. In der Beschreibung erläutern sie das Prädikat „wertvoll“.

Die Owner sehen das Angebot unter „Kampagnenangebote“. Sie können die Entwurfsseite öffnen und geben die konkreten Medien und Konditionen frei. Kleine Bundles werden nach allen Freigaben veröffentlicht. Bei einer bezahlten Kampagne nehmen vier verschiedene Owner teil. Jeder zahlt zum Start 250 € Werbebudget und 19 € Gebühr, insgesamt 269 € netto zuzüglich anfallender Umsatzsteuer. Angebote speichern ihren bei der Einladung geltenden Preis und Rabatt. Vier volle Beiträge finanzieren zusammen 1.000 € Werbebudget für beide Plattformen.

Die öffentliche `/promotion.html?campaign=…` kennzeichnet die Werbung, zeigt geschützte Medienvorschauen und führt zum bestehenden Hauau-Kauf. Owner können ihren Link teilen und Produktbesuche, zugeordnete Verkäufe sowie verfügbare Plattformreichweite und Ausgaben abrufen.

### Einrichtung je Umgebung

Firebase Hosting liefert die Projektkonfiguration. Im lokalen Flutter-Webserver wird das Dev-Projekt verwendet. Für Stripe sind ein funktionierender Checkout, der Hauau-Webhook für abgeschlossene Zahlungen und die Einrichtung von Stripe Tax je Umgebung erforderlich. Stripe Checkout ermittelt die anfallende Steuer anhand der hinterlegten Steuerkonfiguration und Rechnungsadresse.

Adminverwaltung, Creditshop, Sponsoring und Landingpages lassen sich vor der Einrichtung der Anzeigenkonten veröffentlichen. Erst beim Anlegen einer bezahlten Meta-/TikTok-Kampagne liest Hauau die Werbezugänge des aktiven Firebase-Projekts. Fehlt ein Zugang, meldet das Backend dies dem Admin vor der Einladung und Zahlung der Owner.

Vor der ersten bezahlten Kampagne im jeweiligen Projekt für `META_ADS_ACCOUNT_ID`, `META_ADS_ACCESS_TOKEN`, `TIKTOK_ADS_ACCOUNT_ID` und `TIKTOK_ADS_ACCESS_TOKEN` jeweils eine aktive Secret-Version anlegen. Den Laufzeit-Dienstkonten von `paidPromotion` und `processPromotionCampaigns` auf diesen vier Secrets die Rolle `roles/secretmanager.secretAccessor` geben. Die Functions lesen die neueste Version bei der Werbeaktion. Der lokale Functions-Emulator verwendet die Werte seines Prozesses. [Zugriff auf Secret-Versionen](https://docs.cloud.google.com/secret-manager/docs/access-secret-version)

Die Anzeigenkonten rechnen in EUR ab. Die Dev-Umgebung verwendet getrennte Werbekonten. Der Admin bereitet je Kanal eine pausierte Website-Kampagne mit Anzeige, dem vereinbarten Laufzeitbudget und der im Backend angezeigten Landingpage als Ziel vor. Bei einer eigenen Domain muss die konfigurierte `APP_URL` diese Domain verwenden.

Vor der Einladung kontrolliert Hauau Zieladresse, Pausenstatus und Teilbudgets. Nach vier bestätigten Zahlungen aktiviert der geplante Auftrag ab dem vereinbarten Start die gebundenen Kampagnen und pausiert sie am Ende. Plattformfreigaben und Reichweite hängen vom Werbekonto ab. Läuft die Einladungsfrist ohne vollständige Finanzierung ab, erstattet Hauau bereits gezahlte Beiträge. Der Scheduler im lokalen Functions-Emulator schaltet keine Werbung. Die Auslieferung und Abrechnung mit echten Plattformkonten sind vor dem ersten Verkauf separat abzunehmen.

## Entry Points / Screens

### Zahlungs-Übersicht

- Screen: `lib/screens/payment_overview_screen.dart`
- Route: `'/payment-overview'` (siehe `lib/main.dart`)
- Bietet Navigation zu:
  - Credits kaufen (`/credits-shop`)
  - Transaktionen (`TransactionsScreen`)
  - (optional) Zahlungsmethoden (`/payment-methods`, derzeit im Screen auskommentiert)

### Credits-Shop (Stripe Credits Checkout)

- Screen: `lib/screens/credits_shop_screen.dart`
- Route: `'/credits-shop'`
- Logik:
  - Paket-Auswahl + Währung
  - Stripe Redirect Success/Cancel wird über URL-Parameter erkannt

### Transaktionen (Invoices/Downloads)

- Screen: `lib/screens/transactions_screen.dart`
- Datenquelle: `users/<uid>/transactions` (StreamBuilder, orderBy createdAt)
- Filter: all/credits/media

### Seller Sales

- Screen: `lib/screens/seller_sales_screen.dart`
- Route: `'/seller-sales'`
- Datenquelle: `users/<uid>/sales`
- Optionaler Filter nach `avatarId`

## Media-Kauf Flow

### UI: MediaPurchaseDialog

- Widget: `lib/widgets/media_purchase_dialog.dart`
- Entscheidet:
  - Credits-Kauf (wenn genug Credits)
  - Stripe-Kauf (ab Preis >= 2.0)
- Nach Stripe-Redirect nutzt ihr Web-Mechanik (`sessionStorage`) an mehreren Stellen, um “Return to app” abzufangen.

### Service: MediaPurchaseService

- Service: `lib/services/media_purchase_service.dart`
- Kernpunkte:
  - Credit-Check: `users/<uid>.credits`
  - Kauf via Cloud Functions:
    - `purchaseMediaWithCredits`
    - `createMediaCheckoutSession`
  - Markiert Käufe in `users/<uid>/purchased_media/<mediaId>`
  - Bundles werden via Batch geschrieben (Transaktion + purchased_media)

Kern-Beispiel (Credits-Kauf via Cloud Function):

```dart
final callable = FirebaseFunctions.instance.httpsCallable('purchaseMediaWithCredits');
final result = await callable.call({
  'mediaId': media.id,
  'avatarId': media.avatarId,
  'price': media.price ?? 0.0,
  'currency': (media.currency ?? '€') == '\$' ? 'usd' : 'eur',
  'mediaType': 'image', // oder video/audio/document
  'mediaUrl': media.url,
  'mediaName': media.originalFileName ?? 'Media',
});
```

## Porting-Checkliste

1. Screens: `PaymentOverviewScreen`, `CreditsShopScreen`, `TransactionsScreen`, `SellerSalesScreen`
2. Widget: `MediaPurchaseDialog`
3. Service: `MediaPurchaseService` + passende Cloud Functions / Firestore-Struktur
4. Routes in `MaterialApp.routes` übernehmen

## Hinweis “Sprite-Marktplatz”

Im aktuellen hauau-Repo gibt es **keine** Implementierung, die wörtlich `sprite` heißt; falls du ein separates “Sprite”-Feature meinst, sag mir bitte den Screen-/Route-Namen oder den UI-Button-Text, dann dokumentiere ich exakt diese Feature-Fläche.

