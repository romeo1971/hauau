# hauau · Avatar auf einer Website und Cloudflare R2

## Was ohne Cloudflare funktioniert

Der Firebase-Deploy liefert die Vorschauseite, die Gastansicht und die Funktionen für Vorschaubilder und öffentliche Kommentare aus. Er aktiviert R2 nicht automatisch. Die Originale und die Auslieferung gekaufter Dateien bleiben bei Firebase. Ein vorhandener Link im Format `/embed.html?avatarId=…` zeigt nach der Freigabeprüfung zuerst ein Vorschaubild, falls eines vorhanden ist. Erst Play startet Flutter für diesen Avatar. Besucher können die Timeline öffnen, Medien ansehen, öffentliche Kommentare lesen und einen Gastkauf starten. Die Zahlung öffnet sich außerhalb des eingebetteten Fensters. Für die Wiederaufnahme des Gastkaufs benötigt der Browser Sitzungsspeicher. Anmelden oder Registrieren öffnet hauau beim selben Avatar.

## Stand am 30.12.2026

Die Cloudflare-Einrichtung für Dev und Prod ist erfolgt. Die folgenden Einrichtungsschritte dienen als Referenz. Vorhandene Schlüssel bei einem normalen Update beibehalten.

| Umgebung | Privater R2-Bucket | HTTPS-Adresse des Workers |
| --- | --- | --- |
| Dev | `hauau-media-dev` | `https://hauau-media-dev.hauau.workers.dev` |
| Prod | `hauau-media-prod` | `https://hauau-media-prod.hauau.workers.dev` |

Im separaten Konto `hauau` wurden für beide EU-Buckets die Speicherklasse Standard, deaktivierter r2.dev-Zugang, keine eigenen Bucket-Domains und die Ablaufregel für `cache/v1/` geprüft. Die Worker verwenden getrennte Schlüssel. Beide Secret-Manager-Versionen sind aktiv und haben jeweils zwei explizit berechtigte Dienstkonten. Beide Worker lieferten bei ungültigem Zugriff HTTP 403 und bei einer CORS-Vorabfrage mit Range HTTP 204. Die Originaldateien in Firebase wurden dabei nicht abgerufen. Für den produktiven Dauerbetrieb empfiehlt [Cloudflare](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) eine eigene Worker-Domain. Die bestehende private Website bleibt unverändert.

## Liveprüfung vor dem Firebase-Deploy

Die Abfrage der aktiven Wrangler-Version ergab für beide Umgebungen 100 % Traffic auf jeweils einer Version mit dem richtigen Projekt, dem zugehörigen EU-Bucket und dem Schlüssel-Binding. Für die vier bereits veröffentlichten Firebase-Funktionen stimmten die beiden verwendeten Laufzeitkonten jeweils mit den Leserechten am Secret überein.

Der erste lokale Versuch über den Standardzugang der Google-Bibliothek lieferte keine Konfiguration. Die Ursache ist offen. Der wiederverwendbare Test in `functions/test/r2_live_delivery.test.cjs` verwendet die bereits angemeldete Google-CLI und die kompilierte Ticketfunktion aus hauau. Er zeigt damit die Übereinstimmung der Schlüssel, aber noch keinen Secret-Abruf durch eine veröffentlichte Funktion.

- In Dev und danach in Prod akzeptierte der Worker die gültige HEAD-Anfrage mit HTTP 200 und lehnte die abgelaufene mit 403 ab.
- Je ein freigegebenes, zufällig benanntes 90-Byte-Testbild lieferte bei Firebase und bei beiden Teilabrufen über den Worker HTTP 206. Nach dem ersten Teilabruf stimmte der direkt aus dem vorgesehenen privaten R2-Bucket gelesene Block bytegenau mit der gesamten Datei überein. Der zweite Teilabruf lieferte die erwarteten Restbytes. Die Anzahl tatsächlicher Abrufe beim Ursprung wurde dabei nicht gemessen.
- Nach dem versionsgebundenen Löschen war das Original im aktiven Google-Speicher nicht mehr vorhanden. Der noch gültige Link lieferte 403. Die explizite Entfernung des R2-Blocks lieferte 204, Wrangler bestätigte den fehlenden Block. Die reguläre siebentägige Wiederherstellungsfrist der Google-Buckets blieb unverändert. Der automatische Löschtrigger ist damit noch nicht geprüft.
- Der Test bleibt standardmäßig deaktiviert. Für die lesende Prüfung müssen `GCLOUD_PROJECT` und `HAUAU_R2_CHECK` beide das Zielprojekt bezeichnen. Nur mit gesonderter Schreibfreigabe auch `HAUAU_R2_DISPOSABLE` auf dasselbe Projekt setzen und die unten beschriebene Kontoauswahl für Wrangler prüfen. Aus dem Projektstamm mit `node --test functions/test/r2_live_delivery.test.cjs` starten.
- Zum Prüfzeitpunkt lieferte `/embed.html` in beiden Firebase-Projekten noch den App-Einstieg. `avatarEmbedPoster`, `evictAvatarPoster` und `getEmbedComments` fehlten in der Funktionsliste. Beide öffentlichen Endpunkte antworteten mit 404. Es gab keine öffentliche Karte für den vollständigen Besucherablauf.

## Liveprüfung nach dem Firebase-Deploy in Dev

Am 30.12.2026 waren alle sieben geprüften Funktionen in Dev aktiv. Die ausgelieferte `embed.html` und das Hauptskript entsprachen dem bereitgestellten Web-Build. Beide Laufzeitkonten hatten Leserechte am vorgesehenen Secret. Die öffentliche Liste war leer. Für die Abnahme verwendete `functions/test/r2_dev_embed.test.cjs` einen befristeten Testavatar mit eigenem Bild und einer stummen Tonspur. Der Test ist standardmäßig deaktiviert und prüft das Dev-Projekt, den leeren öffentlichen Bestand und die eindeutige Zuordnung aller Schreibzugriffe vorab. Nach abgelaufener CLI-Anmeldung erfolgte zunächst kein Schreibzugriff. Erst die erneute Anmeldung erlaubte den Test.

- Das Vorschaubild vor Play und die einzelne Gastkarte nach Play waren im Codex-Browser sichtbar. Bild und Poster kamen an den geprüften Endpunkten vom Dev-Worker. Die Antworten mit HTTP 206 und 200 stimmten mit den privaten R2-Blöcken überein. Das Lesen der leeren Kommentarliste war erfolgreich. Nach Entfernen des Avatars waren die Zugriffe gesperrt. Die Trigger entfernten beide Blöcke automatisch. Die Nachprüfung fand keine Testdokumente, aktiven Testdateien oder Inventareinträge mehr.
- Beim ersten Lauf schlug die Hörprobe trotz HTTP 200 fehl. Die genauere Prüfung in `functions/test/r2_dev_audio.cjs` zeigte beim zweiten Lauf eine gültige Vorschauversion als eingebettete Audiodaten. Die Antwort enthielt keine Worker-URL. Die Testdateien, die erzeugte Hörprobe und die zugehörigen Einträge wurden auch nach dem Fehlschlag entfernt.
- Die Prüfung mit dem Lösungspartner schloss einen offensichtlichen Ausschluss der Gastanfrage aus. Für diese Probe ist die Original-URL nicht der Lieferweg. `mediaOfferPreview.ts` gibt bei fehlender Konfiguration oder einem Fehler in `mediaDelivery.ts` beim Signieren ebenfalls eine erfolgreiche Antwort mit eingebetteten Daten zurück. Die erfolgreichen Bild- und Posterabrufe benötigen diese Signatur nicht. Die geprüften direkten IAM-Zuweisungen des Laufzeitkontos enthielten kein `iam.serviceAccounts.signBlob`. Die IAM Credentials API war aktiv. Eine zusätzliche Auswertung über Policy Troubleshooter war mangels aktivierter API nicht möglich. Die Logs enthielten keine eindeutige Diagnose. Der Nachweis erfordert einen erneuten Abruf mit tatsächlicher Worker-URL und Bytevergleich.

## R2 bei einer erstmaligen Einrichtung vorbereiten

Der Betreiber veröffentlicht zuerst Dev. Erst nach bestandener Dev-Prüfung alle Schritte für Prod mit `stage=prod` und eigenem Schlüssel wiederholen. Keine Schlüssel in Chat, Dateien, Screenshots oder Befehlsverlauf übernehmen.

1. Für hauau ein [eigenes Anmeldeprofil](https://developers.cloudflare.com/workers/wrangler/profiles/) verwenden. `auth create` nur für die erste Anmeldung oder nach deren Ablauf ausführen. Im Browser ausschließlich das vorgesehene Konto freigeben. Die private Website behält ihr bisheriges Profil. `whoami` verwendet das für diesen Ordner aktivierte Profil. Die Kontowahl per `jq` muss genau ein Konto namens `hauau` ergeben. Bei Fehler abbrechen. Eine bereits gesetzte Variable `CLOUDFLARE_API_TOKEN` hat Vorrang vor dem Profil. Deshalb die folgenden Befehle in einer eigenen Shell ohne vorgegebene Cloudflare-Zugangsdaten ausführen. Im [Dashboard](https://dash.cloudflare.com/) unter „R2 → Übersicht“ prüfen, ob R2 aktiv ist. Die [Aktivierung](https://developers.cloudflare.com/r2/get-started/) kann eine Abrechnung einrichten.

```bash
cd /Users/hhsw/Desktop/hauau/hauau/cloudflare/media
export CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV=false
npx wrangler@4 auth create hauau --scopes account:read user:read workers:write workers_scripts:write --env-file /dev/null
npx wrangler@4 auth activate hauau --env-file /dev/null
npx wrangler@4 whoami --env-file /dev/null
export CLOUDFLARE_ACCOUNT_ID
CLOUDFLARE_ACCOUNT_ID=$(npx wrangler@4 whoami --env-file /dev/null --json | jq -er '[.accounts[] | select(.name | ascii_downcase == "hauau") | .id] | if length == 1 then .[0] else error("Konto hauau nicht eindeutig") end')
stage=dev
project="hauau-$stage"
bucket="hauau-media-$stage"
```

2. Für die erstmalige Einrichtung einen privaten EU-Bucket anlegen. Öffentlichen Bucket-Zugriff über r2.dev und eigene Bucket-Domains deaktiviert lassen. Die [Ablaufregel](https://developers.cloudflare.com/r2/reference/cli-commands/) erfasst auch verwaiste Blöcke. Nach einem Tag werden die Objekte zur Löschung fällig. Bei bereits vorhandenem Bucket erst Zuordnung, Standort und Regeln prüfen.

```bash
npx wrangler@4 r2 bucket create "$bucket" --jurisdiction eu --profile hauau --env-file /dev/null
npx wrangler@4 r2 bucket lifecycle add "$bucket" ephemeral cache/v1/ --expire-days 1 --jurisdiction eu --profile hauau --env-file /dev/null
npx wrangler@4 r2 bucket lifecycle list "$bucket" --jurisdiction eu --profile hauau --env-file /dev/null
npx wrangler@4 deploy --env "$stage" --profile hauau --env-file /dev/null
```

3. Für Dev die ausgegebene HTTPS-Adresse des Workers ohne abschließenden Schrägstrich in `origin` übernehmen. Für Prod eine [eigene Domain des Workers](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) für hauau vorsehen. Der Bucket bleibt privat. Bei der Ersteinrichtung die folgenden Befehle in derselben Shell einzeln ausführen. Bei Fehler abbrechen. Die Worker- und Firebase-Seite müssen dieselben 32 Zufallsbytes als 64 Hexzeichen erhalten. Das ist eine einmalige Einrichtung. Bei normalen Updates den Schlüssel beibehalten.

```bash
printf 'HTTPS-Adresse des Workers eingeben\n'
read -r origin
set +x
key=$(openssl rand -hex 32)
printf '%s' "$key" | npx wrangler@4 secret put MEDIA_KEY --env "$stage" --profile hauau --env-file /dev/null
printf '{"project":"%s","origin":"%s","key":"%s"}' "$project" "$origin" "$key" | gcloud secrets create HAUAU_MEDIA_DELIVERY --project "$project" --data-file=- --replication-policy=automatic
unset key
```

4. Falls das Secret schon existiert, nach Prüfung der bisherigen Konfiguration für einen Wechsel `gcloud secrets versions add HAUAU_MEDIA_DELIVERY --project "$project" --data-file=-` anstelle des Erstellungsbefehls mit derselben Eingabe verwenden. Den tatsächlich verwendeten Laufzeitkonten der Funktionen `getPublicAvatars`, `avatarEmbedPoster`, `getMediaTimelineOffers`, `getMediaOfferPreview`, `onMediaObjectDelete` und `evictAvatarPoster` nur auf dieses Secret Lesezugriff geben. Dafür je Konto dessen E-Mail in `runtime_account` setzen.

```bash
gcloud secrets add-iam-policy-binding HAUAU_MEDIA_DELIVERY --project "$project" --member="serviceAccount:$runtime_account" --role=roles/secretmanager.secretAccessor
```

## Prüfung und Rückweg

- Nach dem jeweiligen Firebase-Deploy einen öffentlichen Premium-Avatar in einer externen Testseite einbetten. Vor Play die Netzwerkanfragen prüfen. Nach Play die Timeline öffnen, eine Vorschau starten, vor- und zurückspulen. Für geeignete Medien die Worker-Domain, HTTP 206 und das korrekte Bild oder Audio prüfen. Dieselbe Datei nach einem Versionswechsel und nach Entzug der Freigabe prüfen. Die erste App-Anmeldung darf sich nicht ändern.
- Einen Gastkauf in Dev mit Stripe-Testdaten prüfen. Nach Zahlung, Abbruch und Rückkehr den Warenkorb und nach Ablauf von Premium den berechtigten Käuferdownload prüfen. Anmeldung und Registrierung separat mit Rückkehr zum selben Avatar prüfen.
- Fehlt die Konfiguration, liefert Firebase die autorisierten Medien wie bisher aus. Ein bereits aktivierter, ausgefallener Worker kann die Wiedergabe stören. Zum Abschalten die folgende Version in das passende Projekt schreiben. Bestehende Instanzen lesen die Konfiguration spätestens beim nächsten Bedarf nach fünf Minuten erneut. Dann die Ansicht neu öffnen. Bereits ausgegebene Links können weiterhin auf den Worker zeigen.

```bash
printf '%s' '{"enabled":false}' | gcloud secrets versions add HAUAU_MEDIA_DELIVERY --project "$project" --data-file=-
```

## Reichweite und Kosten

Auch Aufrufe in hauau verursachen Traffic. Nach Aktivierung werden geeignete öffentliche Audio- und Videodateien der Timeline sowie freigegebene Hör- und Videoproben über den Worker ausgeliefert. Im eingebetteten Avatar kommen Vorschaubild und geeignete Profilmedien hinzu. Private Inhalte, Auslieferung der Kaufdatei, Originalspeicherung und die App selbst werden nicht nach R2 verschoben. Es gibt kein monatliches GB-Limit. Der Worker begrenzt kurze Spitzen je IP und Cloudflare-Standort auf 240 Anfragen in zehn Sekunden.

[R2](https://developers.cloudflare.com/r2/pricing/) berechnet für die Übertragung ins Internet keine Gebühr. Speicher, Operationen und [Worker](https://developers.cloudflare.com/workers/platform/pricing/) können Kosten verursachen. Google liefert fehlende Blöcke von bis zu 4 MiB und prüft bei jedem Abruf einer öffentlichen Originaldatei mit einem Byte die Zugriffsberechtigung und Version. Auch Firebase Hosting, Funktionen und Datenbankzugriffe bleiben relevant. Vor hoher Last echte Zugriffszahlen, Worker-Limits, Speicher und Google-Ausgangstraffic messen.

## Lokaler Nachweis

- 129 Flutter-Tests, 52 Firebase-Emulatortests, sechs Node-Tests zur Medienauslieferung, ein lokaler Test in Cloudflares Worker-Laufzeit mit simuliertem Ursprung und fünf Tests für Navigation und Einbettung bestanden. TypeScript kompiliert. Wrangler hat die Konfiguration von Dev und Prod im Trockenlauf akzeptiert.
- Chrome lud den gebauten Flutter-Client mit lokal simulierten Firebase-Antworten. Die freigegebene Karte verschwand nach Entzug der Freigabe. Die Hauptsitzung blieb unverändert. Ein leerer Link im Codex-Browser zeigte nur die Möglichkeit zum erneuten Versuch.
- Die Cloudflare-Worker sind veröffentlicht. Für den Firebase-Deploy in Dev gilt die Liveprüfung oben. Die Einbettung auf einer fremden Website, die App-Anmeldung, ein echter Stripe-Testkauf, eine Lastmessung und die Abnahme des Firebase-Releases in Prod stehen aus.
