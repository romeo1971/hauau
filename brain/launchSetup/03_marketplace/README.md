# 03) Marketplace (hauau) = Credits/Payments + Media-Käufe + Seller Sales

In eurem Code heißt das Feature nicht “sprite”, sondern ist funktional der **Marktplatz**:

- User kauft **Credits** (Stripe)
- User kauft **Media** (Credits oder Stripe)
- User sieht **Transaktionen/Rechnungen**
- Seller sieht **Verkäufe/Einnahmen**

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

