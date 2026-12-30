# Hauau · Stripe und Stripe Connect

Prüfbericht vom 27. Dezember 2026 mit anschließendem lokalem Korrekturstand · Liveabnahme offen

## Ergebnis nach den lokalen Änderungen

Für alle 26 Punkte ist unten der aktuelle Stand dokumentiert. Die Änderungen betreffen Stripe, Verkäuferkonten, abhängige Käufe, Abrechnung und die zugehörigen Anzeigen. HOME, Start und ⌘R blieben unverändert. Es gab keinen Deploy, keine Änderung an Stripe-Konten und keinen Eingriff in Bestandsdaten.

**94 gezielte lokale Prüfungen bestanden.** Ein Haken kennzeichnet eine eingebaute Änderung. Als Beleg ist je Punkt angegeben, ob der betreffende Ablauf simuliert oder durch Lesen des Codes geprüft wurde. Die ursprüngliche Analyse mit ihren damaligen Zeilennummern steht ab dem Abschnitt „Ausgangslage“. Sie beschreibt den Zustand vor den Änderungen.

| Punkt | Lokaler Stand | Beleg und Grenze |
|---|---|---|
| ✓ H1 | Vor der freiwilligen Trennung prüft der Server direkte Reservierungen, zahlbare Warenkörbe, GHOST und offene Überweisungen. Nach Widerruf werden auch zeitversetzte Überweisungen zur Klärung vorgemerkt. Ein bereits versandter Auftrag wird zuerst gesucht. | In den Emulatoren blockierten offene Aufträge die Trennung. Beim alten Plattformwarenkorb ohne Empfängerliste wurde die Autorisierung vor dem Einzug abgebrochen. Bei vor der Umstellung geöffneten Körben wirkt diese zusätzliche Kontrolle erst vor dem Einzug. Das ursprünglich bestätigte Ziel bleibt erhalten. |
| ✓ H2 | Ein bestehender Auszahlungsauftrag bleibt nach Widerruf sichtbar. Der Hintergrundabgleich sucht den Transfer und kann einen nachweislich noch nicht versandten Auftrag freigeben. Er löst keine neue Überweisung aus. | Verlorene Antwort, Widerruf und zweimaliger Abgleich ergaben eine Überweisung und einen Beleg. Mehrdeutige oder rückgängig gemachte Transfers bleiben offen. |
| ✓ H3 | Das serverseitige Angebot enthält Nutzerbezug, Konto und Konditionen. Der Dialog zeigt die letzten acht Zeichen des Ziels. | Im Emulator scheiterten die alte Bestätigung und eine nachträglich ausgetauschte Zielkennung. |
| ✓ H4 | Externe Erstattung und Streit werden dem Werbe- oder Sponsorauftrag zugeordnet. Bei unklarer Deckung greifen Finanzierungssperre und Stopp der Auslieferung. | Ein vollständig erstattetes Sponsoring blieb auch nach doppeltem Ereignis und verspätetem Checkout gesperrt. Die Reaktion externer Anzeigenplattformen ist offen. Der lokale Stoppauftrag allein belegt kein Ende der Kosten. |
| ✓ H5 | Eine vorzeitige Vollerstattung bleibt gespeichert. Kauf und Gegenbuchung werden zusammen verbucht. | Ohne zweite Zustellung der Erstattung entstanden zwei Belege. Das verfügbare Guthaben blieb unverändert. |
| ✓ H6 | Warenkorb und Einzelkauf laden bei wiederholter alter Bestätigung den tatsächlich bezahlten Stand. Die gespeicherten Zustände für Rechnung, Steuer, Kopie und Erstattung steuern den Wiedereinstieg. | Die Wiederholung nach lokaler Buchung wurde beim Warenkorb simuliert. Ein weiter unbezahlter Stand löste erneut einen Fehler aus. Nicht jeder einzelne Ausfall nach dem Einzug wurde provoziert. Für Medien bleibt die Wiederholung über Webhook oder Rückkehr erforderlich. |
| ✓ H7 | Bei der Besitzprüfung zählen gültige Kopien. Für einen Neukauf entsteht ein eigener Belegplatz. Die vorherigen Kaufbelege bleiben erhalten. | Im Emulator blieb eine zweite Kopie gültig. Nach Erstattung beider Kopien war ein neuer Beleg möglich. Die reguläre Warnung vor einem schnellen Wiederholungskauf bleibt bestehen. |
| ✓ H8 | Der Hintergrundabgleich prüft offene GHOST-Aufträge nach Ablauf des Zahlungsfensters. Er darf nur einen bestätigten Einzug mit passender Freigabe ausliefern. Ein Konflikt bleibt mit Klärgrund gespeichert und wird bei der Statusabfrage angezeigt. | Fehlende Freigabe, Löschmarker und vollständige Erstattung vor Lieferung wurden ohne erneute Belastung simuliert. Normaler Kauf und spätere Auslieferung wurden gesondert geprüft. Der echte Zeitplan ist offen. |
| ✓ M1 | Ein verbrauchter oder abgelaufener Link fordert für dieselbe Zuordnung einen frischen Link an. Der reguläre Rückweg prüft den Verkäuferstatus. | Rückkehrkennung und Zurückweisung einer veralteten Kennung im Emulator geprüft. Browserweiterleitung offen. |
| ✓ M2 | Die Zahlungsmethoden führen zur bestehenden Einrichtung im Profil. | Route und Aufruf im Code geprüft. |
| ✓ M3 | Die Anzeige liest offene Verkäufe, berücksichtigt bereits überwiesene Beträge und kennzeichnet Prüffälle. Oberhalb von 50 Positionen steht dort „50+“ mit Verweis auf die Einzelverkäufe. | Abgleich mit den Verkäuferbelegen im Code. Die Oberfläche mit vielen offenen Verkäufen ist ungeprüft. |
| ✓ M4 | Eine laufende Trennung ist sichtbar. Der Server prüft nach Ablauf der Sperre die Verbindung erneut und wiederholt keine Löschaktion. | Codeprüfung. Bleibt der Abruf bei Stripe uneindeutig, bleibt die Sperre zur Klärung bestehen. |
| ✓ M5 | Vor und nach Erstellung des Dashboard-Links prüft der Server Kontobindung, Trennung, Löschauftrag und Löschreservierung. | Codeprüfung. Die Kontowahl im allgemeinen Standard-Dashboard bleibt bei Stripe. |
| ✓ M6 | Ein Prüfwert bindet den Erstellungsversuch an die bestätigte E-Mail. Bei Änderung sucht der Server zuerst nach dem ursprünglichen Auftrag. | Verlorene Antwort mit zwischenzeitlich geänderter Adresse ergab genau eine Kontoanlage. |
| ✓ M7 | Vor Kontoanlage wird ein Abgleich vorgemerkt. Bei zwischenzeitlicher Löschung bleibt das externe Ergebnis unter `stripeOnboardingReviews` zugeordnet. | Eine simulierte Löschung während der Anlage hinterließ einen Klärfall ohne Profilverknüpfung. Es erfolgt keine automatische Löschung des Standardkontos. |
| ✓ M8 | Die Verkäufer-Rückkehr behält die bestätigte Hauau-Adresse bei. Die Zulassung hängt vom Projekt und vom tatsächlichen Ursprung der Anfrage ab. | Lokaler Test mit simulierter Prod-Zuordnung für www.hauau.de und mit Dev-Zuordnung für localhost. Die echte Rückleitung auf beiden Domains bleibt offen. |
| ✓ M9 | Fehlende E-Mail-Bestätigung, gemeldete Öffnungsfehler und fehlgeschlagene Statusabfragen sind sichtbar. Eine erneute Abfrage ist möglich. | Codeprüfung und Dart-Analyse. Popup-Blocker und Rückkehr am Gerät bleiben ungeprüft. |
| ✓ M10 | Der Zeitstempel des Firestore-Lesevorgangs vor der Stripe-Abfrage schützt den Profilstatus vor älteren Antworten. Das Feld ist serverseitig geschützt. | Schreibpfade und Firestore-Regeln gelesen. Zeitlich vertauschte Liveantworten wurden nicht ausgelöst. |
| ✓ M11 | Karteneinrichtung sowie Dashboard und Auszahlung prüfen Nutzer und Sitzung auch nach asynchronen Schritten. | Tests zu Kartenaktionen und Kontobestätigung bestanden. Schneller Wechsel A → B → A am Gerät bleibt offen. |
| ✓ M12 | Enddatum und offene Monatszahlung werden getrennt übermittelt und können gleichzeitig angezeigt werden. | Server und Speicherkarte gelesen, Dart-Analyse bestanden. |
| ✓ M13 | Das Stripe-Teilrelease enthält GHOST, die Hintergrundabgleiche, die Modusprüfung und die Firestore-Indizes. | Fünf lokale Prüfungen des Veröffentlichungsskripts mit simuliertem Anbieter bestanden. Keine echte Einrichtung oder Veröffentlichung. |
| ✓ M14 | Der ältere Auszahlungsweg prüft den Empfänger und seine Freigabe vor Versand sowie Eindeutigkeit, Betrag, Währung und Zuordnung der Transfergruppe beim Abgleich. | Tests für historische Aufträge und Wiederholungen bestanden. Frühere Kartenschnittstellen und die reine Trennvormerkung bleiben erhalten. Ihre tatsächliche Nutzung ist ungeprüft. |
| ✓ F1 | Bei bestätigter Vollerstattung entzieht hauau den weiteren geschützten Musikdownload. Eigenständig kostenlose Positionen sind ausgenommen. | Im Emulator blieb der Download nach einer doppelt gemeldeten Teilerstattung verfügbar. Erst die zweite Teilerstattung bis zur vollen Summe sperrte den Abruf. Der ursprüngliche Kaufbeleg blieb identisch. |
| ✓ F2 | GHOST prüft den zentralen Zahlungsbeleg vor der Freigabe der offiziellen Fassung und beim Abruf beider Fassungen. | Beide Fassungen einer älteren Bestellung wurden derselben bestätigten Zahlung zugeordnet. Bereits heruntergeladene Kopien bleiben außerhalb der Kontrolle von Hauau. |
| ✓ F3 | Ein Zahlungsstreit über ein Paket bekommt einen eigenen Vorgang mit Verlauf unter `creditBookingReviews`. | Doppelte Meldung eines Verlusts und spätere Freigabe ergaben einen Fall mit zwei Zuständen. Eine pauschale Belastung verbrauchter Credits erfolgt nicht. |
| ✓ F4 | Erstattungen von Abozahlungen werden über den bezahlten Rechnungsvorgang der Periode zugeordnet. Die Fälle liegen unter `creditBookingReviews` oder `storageBookingReviews`. | Doppelte Zustellung für Speicher und Credits ergab je eine Zuordnung. Die bisherige Jahreskorrektur und Geschenkzeiten bleiben bestehen. Die echte Leseberechtigung für Stripe Invoice Payments ist offen. |

**Fachliche Annahmen.** Für F1 und F2 beendet die bestätigte vollständige Erstattung die weitere geschützte Lieferung. Für F3 und F4 bleibt die Entscheidung über Rückbelastung bereits verbrauchter Credits oder Kürzung eines laufenden Zeitraums beim Betreiber. Die neuen Klärfälle sichern den Nachweis. Es erfolgt keine automatische Kündigung aus einem Checkout-Abbruch. Historische Vorgänge ohne erneute Zustellung wurden nicht nachträglich umgebucht.

### Nachweis der Umsetzung

| Auswahl | Bestandene Prüfungen |
|---|---:|
| Wiederholung der ursprünglichen Node-Auswahl aus Abschnitt 6 | 23 |
| Verkäufer, Abrechnung, Transfers, GHOST, Werbung und Creditshop in sechs lokalen Emulator-Testdateien | 28 |
| Gezielte Fälle aus `campaign_editions`, `avatar_bundle_checkout`, `media_checkout_reservation` und `avatar_deletion` | 24 |
| Neue Fälle in `functions/test/stripe_flow_recovery.test.cjs` | 13 |
| Zusätzlicher Direktkauf mit zwei Teilrückzahlungen in `functions/test/avatar_bundle_checkout.test.cjs` | 1 |
| `scripts/test_release_stripe.py` | 5 |
| **Gesamt ohne mehrfach gezählte Wiederholungen** | **94** |

TypeScript wurde lokal kompiliert. Die Dart-Analyse der fünf geänderten Dart-Dateien sowie die Syntaxkontrollen von `web/campaign-admin.js`, `web/ghost-return.js` und der geänderten JSON-Dateien bestanden. Die lokalen Emulatoren liefen mit Demo-Projekten und simulierten Stripe-Antworten. Die Zählung umfasst die Untertests. Die Prüfläufe erfolgten abschnittsweise, mit gezielten Wiederholungen nach den Änderungen.

**Verlauf und Gegenproben.** Die frühere Gesamtprüfung hatte positive Wiederholungsfälle zu weit verallgemeinert. Ein zurückgemeldeter Transfer deckte den Verlust der Kontoverbindung nicht ab. Eine zweimal zugestellte Erstattung deckte die einmalige frühe Erstattung nicht ab. Die neuen Fälle trennen diese Abläufe. Der Lösungspartner prüfte die Löschreihenfolge bei GHOST. Der normale Löschweg gleicht offene Aufträge vor der Sperre ab. Ein vorhandener Löschmarker nach Einzug erforderte eine eigene Gegenprobe. Der Auftrag bleibt in diesem Fall zur Klärung erhalten. Bei der Direktabrechnung wurde die Prüfung der Erstattungen vor die Schreibvorgänge derselben Transaktion gelegt. Ein verlorener Streit allein zählt dort nicht als Vollerstattung. Typfehler und Hinweise der Dart-Analyse wurden vor der Wiederholung behoben.

**Aufteilung.** Die ergänzenden Arbeiten betrafen Pakete und Abos sowie Kampagnen und Sponsoring. Der Hauptlauf integrierte die Änderungen und bearbeitete Connect, Auszahlungen, Medien, GHOST und die gezielten Prüfungen. Die automatische Freigabe lehnte einen zusätzlichen parallelen Medienlauf wegen möglicher Doppelarbeit und eine zweite Statusablage beim Verkäufer wegen möglicher Widersprüche ab. Die Medienprüfung erfolgte im Hauptlauf. Der GHOST-Zugriff verwendet den zentralen Zahlungsbeleg.

**Wartungshinweis.** `stripeCheckout.ts` und `mediaSettlementAdjustments.ts` schreiben bei frühen und späteren Paket-Erstattungen vergleichbare Felder der Gegenbuchung. Ein gemeinsamer Baustein könnte Abweichungen zwischen den Zeitpunkten vermeiden. Eine solche Umstrukturierung ist nicht Teil dieser Korrekturen.

**Vor Veröffentlichung.** Die neue Oberfläche, Functions, Regeln und Indizes müssen zusammen veröffentlicht werden. Der vollständige Firebase-Deploy enthält diese Teile. Vor Prod in Dev die unten genannten Nutzerwege, Stripe-Konto und Modus, Berechtigungen, Connect-Client-ID, Webhookzustellung, neue Zeitpläne und die Bestätigung externer Werbestopps prüfen. Die lokale Prüfung ersetzt diese Nachweise nicht.

## Ausgangslage vor dem Korrekturauftrag

Der reguläre Weg für die Einrichtung eines Stripe-Standardkontos ist im Code vorhanden. Die Rückkehr allein schaltet den Verkäufer nicht frei. **Das größte Risiko betrifft bereits verdientes Geld beim Wechsel oder Verlust der Verbindung.** Bei einem offenen Verkauf kann die Überweisung an das bisherige Konto hängen bleiben. Bei einer offenen manuellen Auszahlung kann der Zugang zum Abgleich verschwinden. Vor der Bestätigung einer neuen Auszahlung kann sich das Ziel ändern.

Die ursprüngliche Prüfung belegte mögliche Fehlerbedingungen. Ein eingetretener Kundenschaden war daraus nicht abzuleiten. Der erste Auftrag umfasste Prüfung und Bericht. Die anschließend beauftragten Änderungen und ihre Grenzen stehen oben.

### Leseschlüssel

- **Hoch** bedeutet ein mögliches Problem bei Geldfluss, Lieferung oder Abschluss eines bezahlten Auftrags. Diese Fälle würde ich vor dem Livegang schließen.
- **Mittel** bedeutet ein Problem bei Einrichtung, Status, Wiederaufnahme oder Betrieb. Bei den als bedingt bezeichneten Punkten entscheidet zusätzlich die tatsächliche Umgebung oder ein bestimmter zeitlicher Ablauf.
- **Fachlich offen** benennt eine nachweisbare Abweichung, deren gewünschte Behandlung das Produkt festlegen muss. Daraus folgt keine eigenmächtige Stornierung oder Sperre.
- Die Zeilen beziehen sich auf den lokalen Prüfstand. Dateinamen mit `.ts` ohne weiteren Pfad liegen unter `functions/src/`. Die vorgeschlagenen Abnahmen wurden nicht als echte Stripe-Vorgänge ausgeführt.

Der Bericht umfasst **8 Fälle hoher Priorität**, **14 weitere Prüfpunkte** und **4 fachliche Entscheidungen**. Die älteren Schnittstellen in M14 werden getrennt von den aktuellen Nutzerwegen bewertet.

## 1 · Wie Verkäufer sich verbinden

| Schritt | Verhalten in Hauau | Wichtigste Belege |
|---|---|---|
| Einstieg und Rückkehr | „Mein Profil“ und `/seller-onboarding` führen zur Verkäuferkarte. Bei nicht angemeldeten Besuchern der Rückkehrroute erscheint die Anmeldung. Auch aus dem Medienverkauf ist die Einrichtung erreichbar. | `lib/widgets/app_drawer.dart:206–209`, `lib/services/media_rights.dart:92`, `lib/main.dart:817–846`, `web/avatar-list-start.js:1329–1366` |
| Verkäuferdaten | Hauau verlangt eine gewerbliche oder berufliche Verkäufererklärung, veröffentlichte Anbieterangaben, eine bestätigte E-Mail und die Gebührenzustimmung. Name und Register werden gegen die frühere Erklärung abgeglichen. Der bestehende Gebührenstand v4 und der neuere Stand v5 werden berücksichtigt. | `lib/widgets/seller_disclosure.dart`, `lib/models/user_profile.dart:5–44`, `sellerDisclosure.ts:36–95`, `sellerOnboarding.ts:63–78` |
| Ersteinrichtung | Nach Zustimmung legt der Server einen Auftrag an. Für die Kontoeinrichtung sendet er Kontotyp Standard, die verifizierte E-Mail und eine technische Auftragskennung an Stripe. Identität und Bankverbindung werden bei Stripe erfasst. Der Server verknüpft das Konto mit dem angemeldeten Hauau-Nutzer. | `lib/screens/user_profile_screen.dart:1354–1427`, `stripeConnect.ts:41–52`, `sellerOnboarding.ts:27–94,119–162`, `web/privacy.html:21` |
| Abbruch, Schließen, Fortsetzen | Die Zuordnung entsteht bereits vor Öffnen der Stripe-Seite. Wer abbricht, kann im Profil mit derselben Zuordnung fortfahren. Ein erfolgreicher Rücksprung und ein ungültiger Link lösen zunächst nur einen Statusabruf aus. Den Sonderfall eines ungültigen Links behandelt Punkt M1. | `sellerOnboarding.ts:57–72,151–172`, `lib/screens/user_profile_screen.dart:214–221,255–262,1440–1456,1618–1623` |
| Freischaltung | Hauau liest den Stripe-Kontostatus über den Server neu. Für `active` verlangt es das unterstützte Gebühren- und Haftungsmodell sowie eingereichte Angaben, freigegebene Zahlungen und Auszahlungen. Weitere Zustände sind `pending`, `restricted`, `reconnect_required` und nach Trennung `disabled`. Eine vorhandene Kontokennung oder `isSeller` allein genügt nicht für eine direkte Kartenzahlung. | `directChargeAccount.ts:4–18`, `stripeConnect.ts:77–118,163–185`, `mediaCheckoutScope.ts:6–16`, `mediaTimeline.ts:106–118` |
| Bestehendes Konto | Eine bestehende Hauau-Zuordnung wird geprüft und weiterverwendet. Für ein beliebiges, bisher unverbundenes Stripe-Konto ist in Hauau kein eigener OAuth-Auswahlablauf erkennbar. Welche Vorbefüllung Stripe bei der Identifizierung anbietet, wurde nicht live geprüft. | `sellerOnboarding.ts:49–72,115–123`, `stripeAccountOwner.ts:59–95` |
| Ersatz und Neuverbindung | Ein ungeeignetes Altmodell kann mit ausdrücklicher Angabe des bisherigen Kontos ersetzt werden. Die alte Zuordnung wird als `superseded` aufbewahrt. Nach einer tatsächlichen Trennung ist sie dagegen `disconnected`. Eine neue Einrichtung ist dann ein neuer Vorgang. Ein Ersatz mit bereits offener manueller Auszahlung wird blockiert. | `sellerOnboarding.ts:57–89,134–165`, `stripeAccountOwner.ts:59–75`, `stripeConnect.ts:125–145,252–261` |
| Dashboard | Profil und Zahlungsmethoden prüfen die erwartete Zuordnung. Für Standardkonten öffnet Hauau die allgemeine Stripe-Dashboard-Adresse. Bei mehreren angemeldeten Stripe-Konten ist damit die Auswahl des erwarteten Kontos im Browser nicht belegt. Für Express wird ein kontobezogener Anmeldelink angefordert. | `lib/screens/user_profile_screen.dart:1556–1599`, `lib/screens/payment_methods_screen.dart:303–333`, `stripeConnect.ts:325–352`, `directChargeAccount.ts:20–27` |
| Freiwillig trennen | Die App fragt die tatsächliche Aktion vorab ab. Standard bzw. vollständiges Dashboard führt zur Aufhebung der Verbindung. Beim anderen Zweig, etwa für ältere Express-Konten, fordert die App ausdrücklich die endgültige Kontolöschung an. Der Server vergleicht Nutzer, Konto und Aktion erneut. Ein abweichender Bestätigungstyp genügt nicht. | `lib/screens/user_profile_screen.dart:1236–1323`, `assets/lang/de.json:36–37`, `stripeConnect.ts:195–269`, `directChargeAccount.ts:29–42` |
| Widerruf bei Stripe | Der signierte Connect-Webhook verarbeitet den Widerruf. Er deaktiviert nur Profile, deren aktuelle Kontokennung noch zum Ereignis passt. Geänderte Kontodaten holt er erneut bei Stripe und verwirft Statusänderungen während einer Trennung. | `stripeConnect.ts:54–145` |
| Hauau-Konto löschen | Vor dem Löschen prüft Hauau unter anderem offene Aufträge, Abos, Sperren, Schulden und laufende manuelle Auszahlungen. Der Löschpfad behält abrechnungsrelevante Zuordnungen für bestehende Buchungen. Die Löschung des Hauau-Profils ist kein Auftrag, ein Stripe-Standardkonto zu löschen. | `lib/services/auth_service.dart:292–350`, `avatarDeletion.ts:163–187`, `accountErasure.ts:363–375`, `firestore.rules:268–275,296–335` |

Stripe beschreibt die Erstellung eines Standardkontos, die Freigabe des Zugriffs auf bestehende Konten und die unterschiedlichen Rückkehrfälle getrennt. [Stripe Connect für Standardkonten](https://docs.stripe.com/connect/standard-accounts) Für das Aufheben der Verbindung müssen Anwendung, Berechtigung und Betriebsmodus passen. [Stripe zur Aufhebung einer Verbindung](https://docs.stripe.com/connect/oauth-reference#post-deauthorize)

## 2 · Wo das Geld verbucht wird

| Weg | Was Hauau bestätigt und was getrennt bleibt |
|---|---|
| Karte eines Käufers | Das Stripe-Kundenkonto ist von der Verkäuferverbindung getrennt. Das Hinzufügen einer Karte startet eine Einrichtung ohne Kauf. Auflisten, Standardkarte und Entfernen prüfen den Kundenbezug. `paymentMethods.ts:24–136`, `cardSetup.ts:5–20`, `stripeAccountOwner.ts:27–57,97 ff.` |
| Medien direkt beim Verkäufer | Der Server prüft das konkrete Verkäuferkonto und bindet die Sitzung an den Auftrag. Kontobezogene Ereignisse laufen über Connect. Gebühren und Berichtigungen haben einen eigenen Weg. `mediaCheckoutScope.ts:6–20`, `stripeEnvironment.ts:48–66`, `mediaCheckout.ts:273–357`, `mediaDirectAdjustments.ts:179–203` |
| Warenkorb über die Plattform | Hauau ordnet bei einer Gesamtzahlung die Positionen, Gebühren und Erlöse den Verkäufern zu. Die Transfers haben eigene Aufträge und Wiederholungen. Bei unklarer Zuordnung einer Rückzahlung kann eine Prüfung erforderlich sein. `campaignCart.ts:732–784`, `mediaConnectSettlement.ts:28–57,95–107,155–196,256–267`, `mediaPlatformCartAdjustments.ts:47–131` |
| GHOST | Nach bestätigter Belastung werden Kauf, Bibliothek und Erlös verbucht. Der Transfer ist frühestens 14 Tage nach Zahlung vorgesehen. Vor dem Transfer prüft Hauau erneut Konto und automatischen Auszahlungsplan. `ghostCash.ts:105–111,167–209`, `marketWallet.ts:117–149`, `mediaConnectSettlement.ts:73,175–178` |
| Verdiente Credits | Das Angebot zeigt Brutto, Gebühr und Netto. Bei Bestätigung wird der Erlös reserviert. Bei unklarem Ausgang dient die Auftragskennung zur erneuten Suche. Bestätigte Ablehnungen können die Reservierung aufheben. `sellerWithdrawal.ts:32–155`, `lib/screens/payment_methods_screen.dart:73–139` |
| Creditpakete und Abos | Paketpreis, Währung, Kundenbezug und Beleg werden abgeglichen. Bestands-Creditabos können verwaltet werden, neue Abschlüsse sind gesperrt. Beim Speicher sind Monatsabo und Jahreszahlung getrennt. Abbruch des offenen Speicher-Checkouts und ausdrückliche Abokündigung sind im Code getrennt. `stripeCheckout.ts:39–177,236–285`, `creditSubscriptions.ts:78–112,132–185`, `storageSubscription.ts:96–153,205–239` |
| Werbung und Sponsoring | Eigene Zahlungsaufträge und eigene interne Erstattungszustände. Beim Start sind Projekt, Zuordnung und bezahlte Plätze relevant. Ein Testkauf für Administratoren hat einen gesonderten Weg. `campaignPayments.ts:111–131,165–185,379–433`, `campaignAdBooking.ts:109–125`, `campaignTestCheckout.ts:15–55` |

**Ein bestätigter Transfer bezeichnet die Gutschrift auf dem Stripe-Konto.** Ein Zahlungseingang auf dem Bankkonto ist damit noch nicht bestätigt. Die Bankauszahlung folgt dem eingerichteten Auszahlungsplan. [Stripe zu Bankauszahlungen verbundener Konten](https://docs.stripe.com/connect/manage-connected-account-payouts) Die deutschen Hinweise unterscheiden diese Schritte ebenfalls in `assets/lang/de.json:610–616`.

## 3 · Hohe Priorität

### H1 · Trennung kann offene Verkaufserlöse blockieren

Eine GHOST-Zahlung wurde verbucht, der Transfer ist für später vorgesehen. Trennt der Verkäufer vor dem Fälligkeitstag seine Verbindung, prüft die Trennfunktion nur `pendingWithdrawal`. Ein solcher automatischer Verkaufsauftrag liegt in `mediaSellerTransfers`. Das Ziel bleibt das bisherige Konto. Seine Zuordnung ist nach der Trennung `disconnected`. Der Transfer akzeptiert als früheres Ziel nur `superseded`. Ein noch nicht versandter positiver Transfer wird dann erneut zurückgestellt. Der regelmäßige Abgleich allein beseitigt die fehlende Berechtigung nicht. Derselbe Konflikt kann bei offenen Plattformwarenkörben entstehen.

**Gegenprobe.** Die ausdrücklich unterstützte Ablösung eines noch autorisierten Altkontos darf weiter auf dessen ursprüngliches Ziel abrechnen. Das erklärt, warum eine Prüfung des Kontoersatzes den Trennfall nicht abdeckt.

**Korrektur und Abnahme.** Vor freiwilliger Trennung noch zahlbare Aufträge und offene Transfers berücksichtigen. Bei externem Widerruf einen sichtbaren Klärungsfall erzeugen. Das Geld weder ungeprüft umleiten noch als ausgezahlt markieren. Kauf, Trennung vor Fälligkeit, Neuverbindung und späteren Zahlungseingang mit beiden Konten verfolgen.

Belege in `stripeConnect.ts:211–226,252–261`, `stripeAccountOwner.ts:59–64`, `ghostCash.ts:194–197`, `campaignCart.ts:265–271,732–773`, `mediaConnectSettlement.ts:33–40,95–106,133–143,262–267`.

### H2 · Widerruf kann den Abgleich einer manuellen Auszahlung ausblenden

Nach Reservierung steht der Erlös vorübergehend nicht mehr zur Verfügung. Geht die Stripe-Antwort verloren, kann die erneute Bestätigung derselben ID nach dem Transfer suchen. Ein externer Widerruf setzt `isSeller` auf falsch. Die Zahlungsmethoden blenden nun den gesamten Verkäuferbereich einschließlich der Schaltfläche für den Abgleich aus. Die offene Reservierung bleibt bestehen und kann auch das Löschen des Kontos blockieren. Im geprüften Ablauf gibt es keinen unabhängig laufenden Abgleich dieser manuellen Aufträge. Eine Neuverbindung kann den Bereich wieder sichtbar machen.

**Korrektur und Abnahme.** Den bestehenden Auftrag unabhängig vom aktuellen Verkäuferstatus zugänglich halten und serverseitig wiederaufnehmen. Bei unklarer Antwort den Transfer prüfen, bevor ein Betrag erneut versandt oder freigegeben wird. Je einen Testfall mit und ohne tatsächlich erfolgten Transfer vorsehen.

Belege in `sellerWithdrawal.ts:50–83,86–155`, `stripeConnect.ts:125–145`, `lib/screens/payment_methods_screen.dart:374–384,735,758–786`, `avatarDeletion.ts:179–186`.

### H3 · Ein offener Auszahlungsdialog ist nicht an das ursprüngliche Ziel gebunden

Im ersten Tab wird das Angebot unter Stripe-Konto A geöffnet. Ein zweiter Tab desselben Hauau-Nutzers wechselt zu einem auszahlungsfähigen Konto B. Bei unveränderten Beträgen und Gebühren kann die erste Bestätigung nun B verwenden. Das Angebot enthält keine Zielkennung. Der Server übernimmt sie bei der ersten Bestätigung aus dem aktuellen Profil. Danach prüft er das festgelegte Ziel. Eine Auszahlung an ein beliebiges fremdes Konto wurde nicht nachgewiesen.

**Korrektur und Abnahme.** Das serverseitige Angebot an Nutzer, Ziel und Konditionen binden, das Ziel unterscheidbar anzeigen und bei einem Wechsel neu bestätigen lassen. Im Zwei-Tab-Fall darf vor erneuter Zustimmung kein Geld reserviert oder versandt werden.

Belege in `lib/screens/payment_methods_screen.dart:73–123` und `sellerWithdrawal.ts:54–81,119–144`.

### H4 · Extern erstattete Werbung kann weiter als bezahlt gelten

Bei einem bereits verbuchten Werbe- oder Sponsorauftrag erreicht eine externe Rückzahlung bzw. ein Zahlungsstreit den allgemeinen Ereignisabgleich. Für `hauau_promotion` ohne Medienabrechnung endet dieser Weg ohne Änderung des Werbeauftrags. Der interne Erstattungsabgleich greift nur bei `refundPending`. Bei unverändertem `paid` können Werbestart oder Sponsorenauslieferung fortgesetzt werden. Das belegt keine tatsächlichen Werbekosten.

**Gegenprobe.** Von Hauau selbst gestartete Rückzahlungen haben einen eigenen Weg. Der frühere Prüfnachweis dafür deckt einen externen Eingriff in Stripe nicht ab.

**Korrektur und Abnahme.** Externe Erstattungen und Streitfälle dem ursprünglichen Auftrag zuordnen. Vollerstattung, Teilbetrag, vorläufige Sperre und endgültige Entscheidung getrennt behandeln. Weitere Auslieferung je nach Deckung anhalten und bei bereits gebuchter Werbung die Anbieterbestätigung nachverfolgen. Vor und nach Werbestart sowie bei Sponsoring prüfen.

Belege in `stripeCheckout.ts:319–348`, `mediaSettlementAdjustments.ts:185–237`, `campaignPayments.ts:428–475`, `campaignAdBooking.ts:109–125`.

### H5 · Ein bereits erstattetes Creditpaket kann erneut als verfügbares Guthaben erscheinen

Trifft die volle Erstattung vor dem Kaufbeleg ein, antwortet der Server für die aktuellen Belegversionen mit einem Fehler. Ein dauerhafter Vermerk fehlt. Die spätere Zahlungsbestätigung kann die Credits gutschreiben. Erst eine weitere Zustellung der Erstattung korrigiert den Betrag oder erzeugt bei zwischenzeitlichem Verbrauch einen Prüffall. Der vorhandene Test führt genau diesen zweiten Aufruf selbst aus. Er belegt die Korrektur bei erneuter Zustellung. Die Lücke davor bleibt bestehen.

**Korrektur und Abnahme.** Eine frühe Erstattung dauerhaft dem Kauf zuordnen und bei der Gutschrift berücksichtigen. Erstattung vor Kaufbeleg, einmalige Zustellung, anschließende Rückkehr und sofortigen Ausgabenversuch prüfen. Anschließend beide Ereignisse mehrfach zustellen und die unveränderte Endsumme kontrollieren.

Belege in `mediaSettlementAdjustments.ts:124–168,207–223`, `stripeCheckout.ts:39–103,244–255`, `lib/screens/payment_overview_screen.dart:98–122`, `functions/test/live_release_checks.test.cjs:95–108`. Stripe garantiert keine feste Reihenfolge der Ereigniszustellung. [Stripe zu Wiederholungen und Ereignisreihenfolge](https://docs.stripe.com/webhooks#event-ordering)

### H6 · Eine wiederholte Zahlungsbestätigung kann offene Nacharbeiten überspringen

Bei manuellem Einzug meldet das ursprüngliche Ereignis den Checkout als abgeschlossen, aber noch unbezahlt. Hauau zieht den Betrag ein, lädt die Sitzung neu und speichert `paid` oder `fulfilled`. Scheitert danach die Steuerbuchung, Rechnung, Kopie oder Einleitung einer Erstattung, trifft bei Wiederholung derselbe ältere Ereignisstand ein. Wegen des bereits gespeicherten Zustands entfällt das erneute Laden. Die Prüfung auf `paid` beendet die Verarbeitung vor der Nacharbeit. Ein aktualisierter, bereits bezahlter Sitzungsstand kann die Arbeit wieder erreichen.

**Korrektur und Abnahme.** Ausstehende Schritte einzeln dauerhaft speichern und auch bei Wiederholung des ursprünglichen Ereignisses fortsetzen. Nach erfolgreicher Belastung jeweils einen Fehler direkt nach der lokalen Buchung simulieren. Genau einen Einzug, eine vollständige Rechnung und je nach Auftrag eine Lieferung oder eine nachvollziehbare Erstattung belegen.

Belege in `campaignCart.ts:608,651–667,777–784,899–910`, `mediaCheckout.ts:291–309,348–357,435–458`, `stripeCheckout.ts:319–325`, `stripeConnect.ts:16–27,92–96`, `lib/services/media_purchase_service.dart:967–978`.

### H7 · Nach voller Rückzahlung können Download und erneuter Kauf gleichzeitig gesperrt sein

Bei einer vollständig erstatteten Position im Plattformwarenkorb verhindert die Dateisperre den Download. Der ursprüngliche Kaufbeleg bleibt erhalten. Der angemeldete Avatar-Warenkorb wertet bei derselben Einzeldatei diesen Beleg weiterhin als Besitz und kann den erneuten Kauf ablehnen. Andere Warenkorbarten haben eigene Regeln für wiederholte Käufe.

**Korrektur und Abnahme.** Beleg und aktuell gültiges Nutzungsrecht getrennt auswerten. Nach Vollerstattung den alten Download sperren und den zulässigen Neukauf derselben Version ermöglichen. Bei Teilrückzahlung und mehreren Exemplaren nur die tatsächlich betroffene Berechtigung ändern.

Belege in `mediaPlatformCartAdjustments.ts:96–109,131`, `campaignDownloads.ts:18–26`, `campaignCart.ts:85–91,148,273–279,519–537`.

### H8 · Ein bezahlter GHOST-Auftrag kann nach einem Abbruch offen bleiben

Bedingung ist ein Ausfall nach dem Einzug und vor dem Speichern der Lieferung. Webhook und Rückkehr können den Auftrag normalerweise wiederaufnehmen. Bleiben die Wiederholungen erfolglos und geht die Rückkehrseite verloren, fehlt nach einem Neustart die nur im Arbeitsspeicher gehaltene Referenz. Nach der Veröffentlichung verschwindet die Kaufaktion. Der Löschabgleich bereinigt nur abgelaufene unbezahlte Fälle und überspringt abgeschlossene Stripe-Sitzungen. Der offene Auftrag kann dann die Kontolöschung verhindern. Bei noch bekannter Bestell-ID bleibt ein Statusabruf möglich.

**Korrektur und Abnahme.** Offene bezahlte Aufträge unabhängig vom Browser erneut prüfen. Abbruch nach Karteneinzug, Neustart nach Veröffentlichung und Rückkehr ohne ursprünglichen Tab müssen zu genau einer Lieferung oder einem ausdrücklichen Klärungsfall führen.

Belege in `ghostCash.ts:44–61,127–185,212–230`, `avatarDeletion.ts:163–181`, `lib/screens/ghost_labels_screen.dart:140–167,402–407`, `web/ghost-return.js:5–19`.

## 4 · Weitere Befunde zu Verbindung, Anzeige und Betrieb

### M1 · Ein abgelaufener Link führt nicht direkt zurück zu Stripe

`seller_return=refresh` und `seller_return=complete` lösen dieselbe Statusabfrage aus. Bei einem abgelaufenen oder schon verwendeten Link ist ein weiterer Klick im Profil nötig. Die App sollte nach Prüfung der aktuellen Anmeldung und Zuordnung einen frischen Link für dasselbe Konto anbieten. Die normale Rückkehr muss weiterhin den aktuellen Status lesen. [Stripe zur Behandlung abgelaufener Links](https://docs.stripe.com/connect/standard-accounts#refresh_url)

Belege in `sellerOnboarding.ts:164–172` und `lib/screens/user_profile_screen.dart:214–221,255–262,1407–1451`.

### M2 · Die Anleitung verweist zum Fortsetzen auf den falschen Menüpunkt

`web/terms.html:35` nennt „Zahlungsmethoden“. In `lib/screens/payment_methods_screen.dart:610–752` stehen Status, Erlöse, Auszahlung und Dashboard. Die tatsächliche Aktion „Einrichtung bei Stripe fortsetzen“ liegt unter „Mein Profil“ in `lib/screens/user_profile_screen.dart:1121–1174,1354–1427`. Die Anleitung korrigieren oder den bestehenden Profilablauf von beiden Stellen erreichbar machen.

### M3 · „Ausstehend“ ist kein verlässlicher Gesamtbetrag offener Transfers

Die Anzeige liest `pendingEarnings` und setzt einen fehlenden Wert auf null. Aktuelle Connect-Verkäufe speichern offene Beträge pro Verkauf und Transfer. Der geprüfte ältere Auszahlungsweg erhöht dagegen `pendingEarnings`. Deshalb kann bei einem vorgemerkten GHOST-Verkauf im Zahlungsbereich 0 € stehen. Die Einzelansicht führt den Übertragungsstatus separat. Offene, vorgemerkte, zur Prüfung angehaltene und bereits übertragene Beträge mit den Einzelverkäufen abstimmen.

Belege in `lib/screens/payment_methods_screen.dart:685–735`, `lib/models/user_profile.dart:186–187`, `lib/screens/seller_sales_screen.dart:195–201,309–324`, `marketWallet.ts:124–143`, `mediaConnectSettlement.ts:42–52`, `creditPayout.ts:122–129`.

### M4 · Eine unklare Trennung kann den Verkauf weiter sperren

Bei bestimmten Fehlern, etwa einem Verbindungsabbruch beim Abruf des Kontos, bleibt `sellerDisconnecting` gesetzt. Nach 120 Sekunden ist ein erneuter Trennversuch möglich. Der Zeitablauf allein hebt die Verkaufssperre nicht auf. Die Profilanzeige wertet die Sperre nicht aus. Der Verkäufer kann deshalb weiterhin „verbunden“ sehen. Einen eigenen Zustand „Trennung wird geprüft“ anzeigen und das tatsächliche Ergebnis bei Stripe abgleichen. Bei ungewissem Ausgang nicht ungeprüft wieder freischalten.

Belege in `stripeConnect.ts:211–248`, `sellerOnboarding.ts:42–46`, `mediaTimeline.ts:106–109`, `lib/models/user_profile.dart:13–44`. Die erforderliche Connect-Client-ID und ihre Betriebsart wurden nicht live geprüft.

### M5 · Dashboard während einer laufenden Trennung oder Löschreservierung

Der Server prüft Nutzer und Kontozuordnung. Er vergleicht nach Erzeugung des Links die Kontokennung und den Löschauftrag. Die frühere Löschreservierung und `sellerDisconnecting` fehlen in dieser Prüfung. Das ist besonders bei kontobezogenen Express-Links relevant. Ein Zugriff durch einen fremden Nutzer ist nicht belegt. Dieselben Lebenszyklusprüfungen wie bei der Einrichtung vor und nach der Linkerzeugung anwenden.

Belege in `stripeConnect.ts:325–352`, `directChargeAccount.ts:24–27`, `stripeAccountOwner.ts:8–12`, `lib/screens/user_profile_screen.dart:1324–1332,1556–1586`.

### M6 · Geänderte E-Mail nach einer verlorenen Erstellungsantwort

Der Entwurf speichert seine Auftragskennung, aber keine feste Zuordnung zur ursprünglich übermittelten E-Mail. Wird die bestätigte Adresse zwischen zwei Versuchen geändert, kann innerhalb von 23 Stunden dieselbe Stripe-Anfragekennung mit anderen Parametern gesendet werden. Stripe kann diese Wiederholung zurückweisen. [Stripe zur Idempotenz](https://docs.stripe.com/api/idempotent_requests)

Der Mock in `functions/test/seller_onboarding_wallet.test.cjs:38–43` vergleicht nur die Kennung. Zuerst klären, ob das ursprüngliche Konto existiert. Eine veränderte Adresse und die neue Zustimmung getrennt behandeln. Keine zweite Kontoanlage auf Verdacht. Quellbelege in `sellerOnboarding.ts:75–94,100–132`.

### M7 · Kontoerstellung und Löschung können sich überschneiden

Wird die Löschung erst während des Stripe-Aufrufs reserviert, verhindert die abschließende Transaktion korrekt eine neue lokale Verknüpfung. Bei bereits erfolgreicher Kontoanlage ist dadurch aber noch kein Abgleich des externen Ergebnisses erfolgt. Ein verwaistes Konto ist möglich, im Betrieb ungeprüft. Über die vorhandene technische Auftragskennung einen Klärungsweg vorsehen. Keine automatische Löschung fremdverwalteter Standardkonten.

Belege in `sellerOnboarding.ts:115–151`, `avatarDeletion.ts:163–187`, `accountErasure.ts:363–375`. Die ausgeführten Löschtests simulieren unter anderem eine Löschung während der Linkerstellung für ein schon zugeordnetes Konto. Das ist eine andere Phase.

### M8 · Rückkehr kann die Website-Adresse wechseln

Die ausdrückliche Freigabe beider Adressen `hauau.de` und `www.hauau.de` gilt in `appOrigin` für den Mediencheckout. Die Verkäuferverbindung nutzt den allgemeinen Zweig. Startet sie auf einer abweichenden Adresse, kann die Rückkehr zur konfigurierten Hauptadresse gehen und eine erneute Anmeldung verlangen. Ob beide Adressen tatsächlich eigenständig verwendet oder vorher vereinheitlicht werden, ist ungeprüft. Beide Einstiegspunkte mit normaler Rückkehr und abgelaufenem Link prüfen. Die Herkunftsprüfung erhalten.

Belege in `sellerOnboarding.ts:13–24,167–170`, `lib/screens/user_profile_screen.dart:1407–1417`, `lib/main.dart:819–846`.

### M9 · Fehlgeschlagene oder verzögerte Einrichtung ist schlecht erkennbar

Bei schon bestätigter Verkäufererklärung kann eine fehlende oder unbestätigte E-Mail den Start ohne sichtbare Erklärung beenden. Nach dem asynchronen Stripe-Aufruf prüft die App bei der Einrichtung den booleschen Rückgabewert von `launchUrl` nicht. Ein Fehler im Statusabruf landet nur in der Diagnoseausgabe. Ein tatsächlich vom Browser blockiertes Fenster wurde nicht beobachtet. Einen nachvollziehbaren Fehler und eine Wiederaufnahme für dasselbe Konto anzeigen.

Belege in `lib/screens/user_profile_screen.dart:255–262,1370–1393,1440–1456`. Der Kartenablauf prüft den Öffnungserfolg bereits in `lib/screens/payment_methods_screen.dart:209–236`.

### M10 · Verspätete Statusantwort für dasselbe Verkäuferkonto

Der Server verwirft Antworten zu einem inzwischen anderen Konto und während der Trennung. Bei zwei zeitlich überlappenden Abfragen desselben Kontos fehlt eine Reihenfolgeprüfung. Ein älterer Stand kann den neueren überschreiben, bis ein weiterer Abgleich erfolgt. Das ist eine mögliche falsche Statusanzeige. Die direkte Kartenabrechnung hat eine zusätzliche Anbieterprüfung. Mit absichtlich umgekehrter Antwortreihenfolge prüfen.

Belege in `stripeConnect.ts:81–87,102–118,163–184`, `mediaCheckoutScope.ts:12–16`.

### M11 · Verspätete Karteneinrichtung nach erneuter Anmeldung

Bei A → B → A kann eine ältere Antwort für A noch den Checkout öffnen oder die Sperre einer neueren Aktion lösen. Das Hinzufügen vergleicht nur die Nutzerkennung. Löschen und Standardkarte vergleichen zusätzlich die Sitzung. Die serverseitige Zuordnung der Karte bleibt davon getrennt. Eine fremde Belastung ist nicht belegt. Die Sitzungsprüfung auch für Start, Rückkehr und Freigabe der Aktion verwenden.

Belege in `lib/screens/payment_methods_screen.dart:42–48,209–264`, `paymentMethods.ts:43–48`, `cardSetup.ts:5–20`.

### M12 · Kündigung verdeckt eine offene Monatszahlung

Beim Speicherabo hat `ending` Vorrang vor `paymentPending`. Die App zeigt nur das Enddatum. Beim Creditabo ist die offene Zahlung separat abfragbar. Enddatum und offene Zahlung getrennt übertragen und zusammen anzeigen. Die Trennung zwischen Checkout-Abbruch und Kündigung beibehalten.

Belege in `storageSubscription.ts:235–239`, `lib/widgets/storage_plan_card.dart:293–317`, `creditSubscriptions.ts:104–110`.

### M13 · Ein Stripe-Teilrelease deckt GHOST nicht ab

`ghostCashCheckout` ist in `functions/src/index.ts:75` exportiert. Es fehlt in der Funktionsliste und im anschließenden Konto- und Modusvergleich von `scripts/release_stripe.py:37–51,230–245`. Bei einem isolierten Wechsel könnte GHOST auf einem anderen Stand bleiben. Der vollständige Firebase-Deploy enthält alle Functions. Die Einrichtung der Stripe-Ziele und die Prüfung der Connect-Client-ID sind dort nicht nachgewiesen. Die synthetische Signaturprobe bestätigt nur die Annahme der Testnachricht. Sie belegt keine fachliche Verarbeitung.

Abnahme mit der vollständigen Funktionsliste, demselben Stripe-Konto und Betriebsmodus je Umgebung sowie echten Testereignissen für Plattform und Connect. Siehe `scripts/release_stripe.py:19–36,180–189`, `scripts/firebase_deploy_all.sh:42–56`, `stripeCheckout.ts:311–316`. Kein Befund über die tatsächlich veröffentlichte Version.

### M14 · Ältere Schnittstellen verhalten sich anders

- `processCreditsPayment` lehnt die aktuelle Verkaufsversion 2 ab. Bei einem älteren Auftrag kann die Suche nach 23 Stunden den ersten Treffer einer Transfergruppe übernehmen. Dort fehlt der vollständige Abgleich von Anzahl, Betrag, Währung und Ziel des aktuellen Auszahlungswegs. Die Sperrprüfung bei der Planung ersetzt keine erneute Prüfung vor Versand. `stripeConnect.ts:148–156`, `creditPayout.ts:51–61,93–129`, Vergleich mit `sellerWithdrawal.ts:97–110,125–144`.
- `requestSellerDisconnect` merkt nur einen Wunsch vor. Der sichtbare Dialog nutzt `disconnectSellerAccount`. Ein automatischer Vollzug aus der Vormerkung wurde im geprüften Ablauf nicht gefunden. `stripeConnect.ts:274–323`, `lib/screens/user_profile_screen.dart:1263–1316`.
- `createSetupIntent` und `createPaymentIntentWithCard` sind zusätzliche exportierte Kartenwege. Der aktuelle Dialog verwendet `createCardSetupCheckout`. Der ältere Weg mit gespeicherter Karte prüft die Kundenzuordnung und verwendet eine Auftragskennung. `paymentMethods.ts:24–52,138–157`, `savedCardIntent.ts:7–55`.

Vor Änderungen die Nutzung durch frühere Clients und offene Altaufträge feststellen. Für diese Schnittstellen wurde kein aktiver Aufruf durch die geprüfte aktuelle Karten- oder Verkäuferoberfläche festgestellt.

## 5 · Fachlich offene Fälle vor dem Livegang

Die folgenden Abweichungen sind im Code nachvollziehbar. Vor dem Livegang sollte feststehen, welche Leistung bestehen bleibt und wann Hauau einen prüfbaren Vorgang anlegt. Die getrennte Aufbewahrung des ursprünglichen Belegs ist sinnvoll.

| Fall | Aktuelles Verhalten | Erforderliche Entscheidung |
|---|---|---|
| F1 · Erstatteter Direktkauf | Eine reguläre Erstattung korrigiert Gebühren und Verkäuferbuchung. Bei einem bereits freigegebenen Musikdownload können die Prüfungen für den Käufer weiterhin erfüllt sein. Doppelzahlungen und die besondere Musikprüfung haben gesonderte Zustände. `mediaSettlementAdjustments.ts:194–203`, `mediaDirectAdjustments.ts:179–203`, `campaignDownloads.ts:37–45`. | Festlegen, wann nach Vollerstattung der weitere Download endet. Vorgang und Gutschrift unverändert nachweisbar halten. |
| F2 · GHOST vor Veröffentlichung erstattet | Die Verkäuferabrechnung wird korrigiert. Der Eintrag für die spätere Veröffentlichung und der Bibliothekseintrag bleiben bestehen. Die offizielle Fassung kann deshalb nach vollständiger Rückzahlung neu bereitgestellt werden. `ghostCash.ts:199–209`, `mediaSettlementAdjustments.ts:82–110`, `ghostLabels.ts:253–273`, `campaignDownloads.ts:18–35,111–122`. | Ausdrücklich entscheiden, ob die bisherige Kopie und die spätere neue Fassung nach Rückzahlung weiter beansprucht werden dürfen. Vor Veröffentlichung und Download dieselbe Regel anwenden. |
| F3 · Verlorener Zahlungsstreit über ein Creditpaket | Der Abgleich erkennt die Belastung. Die Korrektur des Pakets greift bei Erstattung, ein verlorener Streit allein erreicht weder sie noch einen erkennbaren Paketprüffall. `mediaSettlementAdjustments.ts:185–237`. | Endgültigen Verlust, vorläufige Belastung und Wiederfreigabe unterscheiden. Verbrauchtes Guthaben, parallele Erstattung und Verkäufererlös getrennt behandeln. Mindestens einen eindeutig zugeordneten Prüffall anlegen. |
| F4 · Erstattung von Aborechnungen | Bezahlt gemeldete Bestands-Creditabos schreiben einmalig gut. Die Erstattung dieser Rechnung korrigiert die Credits im geprüften Weg nicht. Beim monatlichen Speicher beendet eine volle Erstattung allein den Anspruch nicht. Für die Jahreszahlung existiert eine gesonderte Korrektur. Ein unabhängiger Geschenkzeitraum bleibt absichtlich erhalten. `creditSubscriptions.ts:132–185`, `storageSubscription.ts:96–153`, `functions/test/storage_legal.test.cjs:95–106`. | Für jeden bezahlten Zeitraum bestimmen, welche Leistung bei Teil- oder Vollerstattung bestehen bleibt. Keine automatische Kündigung aus einem bloßen Checkout-Abbruch ableiten. |

## 6 · Prüfprotokoll und Grenzen der ursprünglichen Analyse

**Ausgeführt.** Die Hauptprüfung verfolgte Verkäuferprofil, Connect, Auszahlungen, Datenbindung, Rückkehr und Löschung. Drei ergänzende Reviews betrachteten Karten, Credits und Abos (`domain_logic_guard`), Medienkauf und Wiederaufnahme (`integrations_offline_guard`) sowie Werbung, GHOST und Veröffentlichung (`architecture_guard`). Die Befunde wurden mit den betreffenden Quellpfaden zusammengeführt. Dies war eine gezielte Stripe-Prüfung. Das Urteil gilt für die hier benannten Abläufe.

| Lokale Auswahl vorhandener Node-Tests | Ergebnis | Geprüfte Beispiele |
|---|---:|---|
| `functions/test/seller_timeline_guards.test.cjs` | 8 bestanden | Unpassende Nutzer- und Kontobestätigung, veraltete Kartenaktion, Trennwunsch bei Profilwechsel, Trennung gegenüber Löschung, vier Fälle bei Einrichtung und Löschung |
| `functions/test/campaign_checkout_session.test.cjs` | 6 bestanden | Veraltetes Angebot, Deckung je Position, Wiederaufnahme bei Antwortverlust, Preis- oder Dateiwechsel, Gast und Käuferwechsel |
| `functions/test/live_release_checks.test.cjs` | 9 bestanden | Zuordnung von GHOST, Paket-Erstattungen einschließlich früher Zustellung, verbrauchtes Guthaben, Premium-Checkout, Teilerstattung, Avatar-Kauf und Rückkehradresse |
| **Summe der gezielten Auswahl** | **23 bestanden, 0 fehlgeschlagen, 0 übersprungen** | Lokale Tests mit simulierten Abhängigkeiten. Keine Prüfung einer echten Zahlungsumgebung. |

Die Node-Auswahl nutzt vorhandene lokale Module, unter anderem aus `functions/lib`. Es wurde kein neuer Build gestartet. Eine Node-Warnung zur Modulart von `web/campaign-templates.js` führte zu keinem Testfehler. Für die fachliche Bewertung wurde der TypeScript-Quellstand gesondert gelesen.

<details>
<summary>Ausgeführte Testauswahl</summary>

```sh
node --test --test-concurrency=1 --test-name-pattern='the disconnect callable|card actions reject|disconnect requests recheck|a disconnect confirmation|seller onboarding respects|checkout rejects a stale quote|credits require every placement|credit coverage rejection|a different price or file|guest Stripe returns|a late Stripe response|GHOST accepts only|full refund v|an earlier refund retries|spent credit and unrelated|premium checkout continues|provider action on a partial refund|avatar credit checkout refuses|media return checks' functions/test/seller_timeline_guards.test.cjs functions/test/campaign_checkout_session.test.cjs functions/test/live_release_checks.test.cjs
```

</details>

**Gegenprüfungen und Grenzen früherer Aussagen**

- Der geschützte Profilbereich in `firestore.rules:268–275,319–335` und die serverseitige Kontozuordnung in `stripeAccountOwner.ts:59–95` verhindern im untersuchten Profilpfad ein freies Setzen der Stripe-Zuordnung per Client. Käufer- und Verkäuferkonten sind getrennt. Der geprüfte Trennaufruf akzeptiert keine vertauschte Löschbestätigung.
- Die beiden Webhookwege für Plattform und Connect prüfen Signaturen und Betriebsmodus. Bei Connect-Checkouts gleicht Hauau Konto, Bestellung und Sitzung ab. Ein zusätzlicher Medienendpunkt enthält teilweise dieselben Verarbeitungsschritte. Welche Ziele tatsächlich abonniert sind, wurde nicht abgefragt. Belege in `stripeCheckout.ts:293–367`, `stripeConnect.ts:13–30,54–96`, `stripeEnvironment.ts:48–86`, `mediaCheckout.ts:220–263`.
- Die frühere Nachprüfung zu Projektzuordnung und Zahlungsrelease bleibt für ihre dort aufgeführten Ziele nachvollziehbar. Die spezifische GHOST-Lücke M13 liegt außerhalb jener Liste. [Frühere Nachprüfung, Punkte 86 und 87](./2026-12-27_hauau_waechter_nachpruefung.md)
- Eine abgelaufene Reservierung allein gibt keinen ungeprüften Wechsel zur Creditzahlung frei. Die Auftragswege gleichen frühere Bestellungen ab. `mediaCheckoutReservation.ts:79–110,258–274`, `mediaPurchase.ts:191–195,265–285`. Die frühere Sorge, ein alter Abbruch könne ein zwischenzeitlich bezahltes Speicherabo kündigen, bestätigt sich im aktuellen Pfad nicht. `storageSubscription.ts:224–239`, `lib/widgets/storage_plan_card.dart:293–301`.
- Die für H5 ausbleibende zweite Zustellung, der in H6 bereits gespeicherte lokale Erfolg und die in H1 tatsächlich aufgehobene Verbindung sind jeweils andere Zustände als die positiv geprüften Wiederholungen. Aus den bestandenen Einzelprüfungen folgt keine pauschale Freigabe.

### Nachprüfung am 30.12.2026 · Basic nach Verlassen von Stripe

Die Aboansicht zeigte nach der Rückkehr von Stripe eine andere Darstellung. Die lokal ausgelieferten Skripte von `localhost` und `127.0.0.1` stimmten vor der Korrektur mit dem Web-Build überein. In `lib/widgets/storage_plan_card.dart` ersetzte eine zweite Darstellung die Tarifkacheln, sobald der Zahlungsstatus von `none` abwich. Der angefangene Checkout hatte den Zustand `open`, der aktuell genutzte Tarif war weiterhin Basic.

`functions/src/storageSubscription.ts` führt Erfolg und Rückkehr über denselben Link zurück. Das Verlassen der Stripe-Seite ist kein Aufruf von `cancel`. `shopCheckoutRecovery.ts` setzt den Ablauf auf 24 Stunden ab dem ursprünglichen Start. Ein erneuter Statusabruf verlängert die Zeit nicht. Nach Ablauf gibt die Statusprüfung den Platz frei. Ein bestätigter Abbruch in hauau beendet die zugehörige offene Sitzung sofort. Auftragsdaten und Laufzeit der bezahlbaren Sitzung sind zu unterscheiden.

Im ersten Versuch blieben die Kacheln sichtbar. Ein Tarifwechsel löste bei einem offenen Checkout noch einen Dialog aus. Dieser Zwischenstand ist durch die unten beschriebene lokale Tarifauswahl abgelöst.

Die lokale Vorschau auf Port 8080 zeigte nach erneutem Laden Tarifkacheln, die Fortsetzung der Monatsauswahl und den aktuellen Basic-Tarif. Kein realer Zahlungs- oder Abbruchaufruf. Dart-Analyse und 48 VM-Tests bestanden. Der Webtest war auf der VM übersprungen. Der vollständige Chrome-Lauf blieb beim ersten Profiltest mit Sprachkatalog stehen und wurde beendet. Die gezielte Chrome-Auswahl ohne diesen Katalog bestand alle 14 Tests inklusive Premium und Google-Popup mit simulierten Diensten. Die Änderung an der Ansicht entstand nach dem geprüften Dev-Deploy. Der ergänzte Checkout-Test in `functions/test/storage_legal.test.cjs` bestand mit lokalem Firestore und simuliertem Stripe. Er prüft für den Monats- und Jahresabschluss sowie frühere Jahreskäufe den Ablauf ab dem ursprünglichen Start, das Basic-Limit, dieselbe Auftragskennung und genau eine Checkout-Erstellung trotz Wiederaufnahme.

### Änderung am 30.12.2026 · Ausdrücklicher Abbruch im Stripe-Checkout

Nach der Nachprüfung erhielt der Abbruch bei neuen Premium-Bestellungen eine eigene Rückkehradresse. Der gemeinsame Rücksprung zum Erfolg und bei Abbruch betrifft nur frühere Aufträge. Stripe erhält für neue Zahlungen die geprüfte Adresse der App und für den Abbruch zusätzlich die zufällige Auftragskennung. Die Version der Rückkehr wird mit dem Auftrag gespeichert, damit die Wiederaufnahme einer alten Sitzung mit denselben Stripe-Parametern erfolgt. Dieser Zwischenstand erfasste nur die ausdrückliche Stripe-Rückkehr. Beim erneuten Öffnen mit einer älteren Bestellung erschien weiterhin der Dialog.

Der Lösungspartner identifizierte die Sonderbehandlung des Editor-Tabs in `web/index.html`. Dieser Tab darf bei Abbruch erst schließen, nachdem die angemeldete Aboansicht die aktuelle Bestellung abgeglichen hat. Bei vollständiger und eindeutiger Rückkehr fordert die Tarifkarte sofort den bestehenden `cancel`-Aufruf mit der zurückgegebenen Kennung an. Nach Bestätigung entfernt sie die Kennung aus der Adresse. Bei unbestätigtem Ergebnis bleibt ein erneuter Versuch möglich. Bei fehlender Anmeldung ist die Anmeldung im jeweiligen Browser erforderlich.

Die Funktion prüft Konto, aktuelle Bestellung und die dazugehörige Stripe-Sitzung. Sie beendet nur offene Checkouts. Geht die Stripe-Antwort verloren oder war eine Zahlung in einem zweiten Tab schneller, gleicht sie den aktuellen Sitzungsstatus erneut ab. Die Freigabe prüft die Bestellung in einer Transaktion. Eine neuere Bestellung bleibt bestehen. Die getrennte Abo-Kündigung, die Belege und ein vorhandener Premium-Anspruch bleiben unberührt.

TypeScript und der lokale Web-Build gelangen. Dart meldete sieben bestehende Hinweise in der Web-Hilfsdatei, keine Fehler. 20 Prüfungen mit Firestore und Storage im Emulator, zwei gezielte Node-Prüfungen zur Web-Rückkehr und Hostwahl sowie 15 Premium-Prüfungen in Chrome und 13 in der VM bestanden. Die Zahlungsdienste waren simuliert. Abgedeckt waren unter anderem Verlust der Antwort, gleichzeitiger Abschluss der Zahlung, alte Abbruchadresse nach einem weiteren Kaufversuch, Basic nach Abbruch, erneutes Öffnen und der reguläre Erfolgsweg.

Die Skripte auf beiden lokalen Adressen an Port 8080 stimmten mit der neu erstellten Vorschau überein. Nach normalem Neuladen im angemeldeten Codex-Browser war während der Statusabfrage kurz nur die Überschrift sichtbar, anschließend die aktuelle Basic-Anzeige mit dem älteren fortsetzbaren Vorgang. Es wurde kein echter Checkout gestartet oder beendet. Externe Rückkehr bei Stripe, mobile Systembrowser und der vollständige Ablauf im Editor mit echtem Stripe stehen für die Abnahme nach dem Dev-Deploy aus. Prod blieb unverändert.

### Lokale Tarifauswahl am 30.12.2026

**Befund.** Der Klick auf eine andere Kachel rief bei einem älteren offenen Checkout den Abbruchdialog auf. Außerdem überdauerte die unbestätigte Auswahl den Seitenwechsel im Navigator. Der Lösungspartner wies auf das Schließen des Editor-Dialogs bei erfolgreicher Übergabe an Stripe hin. Ein Abbruch bei jedem Schließen oder Hintergrundwechsel hätte auch diese Übergabe gestört.

**Lösung und lokale Abnahme.** In `lib/widgets/storage_plan_card.dart` bleibt die Auswahl bis zum Verlassen der Karte lokal. Nur der Bezahlbutton startet Stripe. Beim Wiedereinstieg prüft die Karte den Tarif und beendet einen noch offenen Vorgang anhand der zurückgegebenen Kennung. Bei bekannter Rückkehr gilt ausschließlich die vorherige Kennung. Nach einer verspäteten Startantwort ohne Übergabe räumt die Karte den offenen Checkout für dieselbe Anmeldung auf. Der Schlüssel für den Dialog entfiel in allen 36 Sprachen und der Vorlage.

In `functions/src/storageSubscription.ts` darf nur der Start eine Stripe-Sitzung erstellen. Ohne gespeicherte Sitzungskennung sucht der Statusabgleich die bestehende Sitzung. Eine noch unklare Antwort gibt die Reservierung nicht vorzeitig frei. Die Bereinigung entfernt den passenden unbezahlten Entwurf nach bestätigtem Ablauf und prüft auf vorhandene Belege. Bei geschlossenem Stripe-Tab ohne Rückkehr kann dieselbe Bereinigung über das Ereignis `checkout.session.expired` laufen. Die Kündigung bezahlter Abos bleibt separat.

Im angemeldeten lokalen Codex-Tab mit Dev-Daten waren anfangs der Dialog und die Fortsetzung sichtbar. Nach dem Wechsel zur neuen Vorschau war Basic ausgewählt. Wiederholte Wechsel zwischen Monat, Jahr und Basic zeigten nur für Premium den Bezahlbutton. Zurück, Menü, Abonnement und erneutes Laden ergaben wieder Basic ohne Dialog. Beim ersten schnellen Menüversuch während des Seitenwechsels war der Eintrag noch nicht erreichbar. Nach abgeschlossener Navigation gelang der Rückweg. Der Hinweistext reagierte auf Doppelklick, die Kacheln blieben bedienbar. Beide lokalen Adressen auf Port 8080 lieferten das aktuelle Skript.

Eine falsch platzierte lokale Testfunktion wurde nach dem ersten Analyzer-Lauf korrigiert. Die abschließende Dart-Analyse ergab sieben vorhandene Hinweise in der Web-Hilfsdatei. TypeScript und der Vorschau-Build gelangen. 19 Premium-Tests in Chrome, 17 in der VM, 20 Emulatorprüfungen und zwei gezielte Node-Prüfungen bestanden. Der Emulator deckte auch eine fehlende Sitzungskennung während der Erstellung, spätere Zahlung, wiederholte Ablaufmeldung und Belegschutz ab. Keine neue echte Zahlung. Stripe, mobiler Systembrowser und Webhook-Zustellung sind nur simuliert bzw. nach Veröffentlichung in Dev zu prüfen. Kein Deploy und keine direkte Kontrolle des früheren Auftragsdokuments in Dev.

### Dev-Prüfung am 30.12.2026 nach dem Deploy durch den Nutzer

Die Abo-Funktion und der Stripe-Webhook waren aktiv. Die laufende Vorschau im Codex-Browser und das von Dev-Hosting ausgelieferte Hauptskript waren bytegleich. Die separate lokale Datei unter `build/web` hatte eine andere Prüfsumme. Für diese Prüfung zählte das tatsächlich gelieferte Skript.

1. Im angemeldeten Tab war Basic mit 250 MB aktiv. Die Monatsauswahl ließ die Anzahl aktiver Abo-Zuordnungen bei null.
2. Erst nach Klick auf den Bezahlbutton öffnete sich die Stripe-Sandbox mit 1,99 € für den Monat. Der offene Firestore-Auftrag passte zur Sitzung im Browser. Vor dem Abbruch gab es dafür keine Rechnung.
3. Der Stripe-Link „Zurück zu hauau Sandbox“ führte ohne Eingabe von Zahlungsdaten zur Aboansicht. Die Rückkehrkennung verschwand. Die aktive Dev-Funktion beantwortete die Aufrufe zum Start und zur Rückkehr erfolgreich.
4. Die direkten Firestore-Abfragen auf Abo-Zuordnung und konkrete Bestellung ergaben jeweils `NOT_FOUND`. Die separat gelesene Rechnungssammlung war leer. Die Speicherwerte blieben unverändert, ohne Premium-Laufzeit oder Abo-Kennung. Nach Neuladen und erneutem Einstieg über das Menü waren weiterhin Basic und 250 MB sichtbar, ohne Dialog oder Zahlungsfortsetzung. Der zweite Datenbankabgleich bestätigte die Bereinigung.

**Grenze des Nachweises.** Von zwei Monatsdokumenten während des Bezahlvorgangs blieb ein älterer Testeintrag ohne Rechnung und ohne aktuelle Abo-Zuordnung bestehen. Er gehörte zu einem früheren Versuch und wurde bei der Prüfung nicht verändert. Eine separate Stripe-CLI-Abfrage war mangels gültiger Anmeldung nicht möglich. Der Browser-Zurückweg führte zur Startseite. Die Bestätigung gilt für den beschriebenen Abbruch in der Sandbox mit Dev-Backend. Das Schließen des Stripe-Tabs ohne Rückkehr und Prod blieben ungeprüft.

**Nachtrag zur freigegebenen Dev-Bereinigung.** Der alte Monatsentwurf wurde anhand beider Zeitstempel, seiner Kontozuordnung und der Stripe-Testkennung eindeutig zugeordnet. Vor der Löschung gab es keine Abo-Zuordnung, Rechnung oder Unterkollektion zum Auftrag. Gelöscht wurde nur die geprüfte Dokumentversion in Dev. Die anschließenden Einzelabrufe bestätigten das Fehlen von Bestellung und Abo-Zuordnung. Die Listen der Bestellungen, Rechnungen und Unterkollektionen waren leer, ebenso die Abfrage einschließlich fehlender Elterndokumente. Nach dem Neuladen im Codex-Browser war weiterhin Basic mit 250 MB aktiv. Die Speicherwerte blieben gleich. Bei Stripe selbst und in Prod wurde nichts geändert.

### Dev-Prüfung am 30.12.2026 bei geschlossenem Stripe-Tab

Die Vorschau und Dev-Hosting lieferten dasselbe Hauptskript. Für den Test blieb der geöffnete Avatar-Dialog unangetastet. Zu Beginn war Basic aktiv und in Firestore gab es keine Abo-Aufträge. Im separaten Tab wurde der Monats-Checkout mit der passenden Dev-Bestellung abgeglichen. Der Stripe-Sandbox-Tab wurde ohne Zahlungsdaten und ohne Betätigung des Rückkehrlinks geschlossen.

- Direkt nach dem Schließen und bei der Kontrollabfrage vor dem Wiedereinstieg blieben die Zuordnung und dieselbe unbezahlte Bestellung in Firestore. Es gab weder einen Premium-Anspruch noch eine Rechnung.
- Auch nach dem Öffnen der Startseite und des Menüs war derselbe Auftrag vorhanden.
- Beim Öffnen von „Abonnement“ bereinigte die App den Auftrag ohne weitere Eingabe. Beide Dokumente fehlten anschließend. Die Auftrags- und Rechnungslisten sowie die Unterkollektionen waren leer. Auch die Abfrage mit fehlenden Elterndokumenten lieferte nach dem Neuladen keine Treffer. Basic mit 250 MB blieb ausgewählt. Es erschien kein Zahlungsdialog. Beide Prüftabs wurden geschlossen.

Der Lösungspartner bestätigte den Einstieg über die Tarifkarte. Für eine ausbleibende Rückkehr setzt `shopCheckoutRecovery.ts` die Ablaufzeit auf 24 Stunden ab dem Start. `reconcileStorageEnd` verarbeitet die Ablaufmeldung. Der tatsächliche zeitgesteuerte Ablauf ohne Wiedereinstieg wurde hier nicht beobachtet. Prod blieb unberührt.

### Offene Abnahme über die normale Oberfläche

| Ablauf | Erforderlicher Nachweis |
|---|---|
| Erstverbindung | Mit Testkonto im Profil starten, Angaben bestätigen, bei Stripe abbrechen, im Profil fortsetzen, denselben Account behalten und erst nach vollständiger Prüfung als aktiv sehen. |
| Rückkehr | Auf beiden Hauau-Adressen, im ursprünglichen und neuen Tab, nach Abmeldung sowie auf einem Mobilgerät zurückkehren. Link zweimal öffnen und Ablauf provozieren. Kein falscher Nutzer, kein zweites Konto, verständliche Wiederaufnahme. |
| Dashboard und Trennung | Zwei Stripe-Konten im Browser, Standard- und unterstützte Altkonten, Abbruch des Dialogs, Trennung, Widerruf, verlorene Antwort und Neuverbindung prüfen. Die endgültige Kontolöschung nur mit eigens dafür vorgesehenem Testkonto untersuchen. |
| Auszahlung | Manuellen Auftrag, automatischen Warenkorbtransfer und GHOST-Vormerkung mit offenem, gewechseltem und entzogenem Ziel durchspielen. Transfer und tatsächliche Bankauszahlung getrennt nachweisen. |
| Zahlung und Lieferung | Gäste, angemeldete Käufer, gespeicherte Karte, erforderliche Bankbestätigung, zwei Tabs, abgebrochene Rückkehr, alter und neuer Zahlungsstand, Kopie, Rechnung und erneuter Kauf. |
| Erstattung und Streit | Volle und anteilige Erstattung, frühe und doppelte Zustellung, Streitverlust und Wiederfreigabe je Produkt. Erlös, Guthaben, Download, Werbeauslieferung und Rechnung gemeinsam abgleichen. |
| Betrieb | Tatsächlich veröffentlichte Funktionen, Modus, Konto, Connect-Client-ID, Berechtigungen, Signaturziele, Zustellung, Wiederholungen und wartende Aufträge je Umgebung prüfen. |

**Nicht ausgeführt.** Keine Anmeldung im Browser oder auf einem Gerät, keine echten Stripe-Test- oder Livekonten, keine Identitätsprüfung, keine echte Kartenautorisierung, keine Bankbuchung, kein Kauf, kein Widerruf, keine Erstattung und kein Kontolöschvorgang. Keine Prüfung von Produktionsdaten, Konfigurationswerten oder veröffentlichten Versionen. Keine App- oder Emulatorstarts und kein Deploy. Die externen Nachweise beschränken sich auf die verlinkte öffentliche Stripe-Dokumentation.

**Fortschreibung.** Die früheren Befunde sind als Ausgangslage erhalten. Maßgeblich für die lokale Umsetzung ist der Abschnitt „Ergebnis nach den lokalen Änderungen“ am Anfang des Berichts.
