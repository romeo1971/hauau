# Hauau · Vorbereitung des Neustarts für Dev und Prod

Stand 29.12.2026, UTC. Die Cloud-Abfragen dieses Abgleichs waren ausschließlich lesend. Der Plan enthält keine ausführbaren Löschbefehle und erteilt keine Freigabe. Zwischen den Abfragen hat sich der Bestand verändert. Vor jeder späteren Aktion gilt der dann neu geprüfte Stand im jeweiligen Projekt.

## Ziel und geschützte Daten

- **Dev** – Den verifizierten Hauptadmin mit derselben Auth-UID, Anmeldung, Rollenbindung in `campaignSettings/principal` und dem zugehörigen Basisprofil erhalten. Das Profil und die Rechte dieses Kontos schützen. Persönliche Testinhalte davon getrennt behandeln. Für den Admin wurden kein eigener zugeordneter Avatar und keine Datei unter dem persönlichen Nutzerpräfix gefunden.
- **Prod** – Die konfigurierte Hauptadmin-Adresse war weder registriert noch gebunden. Keine Bindung an einen früheren Nutzer und keine Übernahme der Dev-UID. Die spätere Registrierung mit bestätigter Hauptadresse und der normale Rollenabruf können die Bindung im Prod-Projekt herstellen.
- **Beide Projekte** – Firestore-Datenbank, Regeln, Indexdefinitionen, Funktionen, Hosting, App-Assets, rechtliche App-Inhalte, technische Schlüssel, Secret Manager und Infrastruktur schützen. Eventuell seither angelegte App-Tarife, Verträge, Vorlagen und Werbekonfigurationen einzeln abgrenzen. Die früher abgefragten Collections enthielten keine solchen Konfigurationen. Verweise auf Testnutzer oder Avatare sind keine eigenständige App-Konfiguration.
- **Gemeinsames Pinecone-Ziel** – Die aktiven Funktionen beider Projekte verweisen auf denselben Index `avatars-index` am selben Host. Den Index, globale Wissensbereiche und fremde oder ungeklärte Zuordnungen schützen. Kein projektweites Leeren des Index. Bei späteren Änderungen muss jede Zuordnung mit beiden Projekten abgeglichen werden.

## Gemessener Ausgangsstand

| Prüfpunkt | hauau-dev vor der Nutzerbereinigung | hauau-prod nach der vom Nutzer gemeldeten Leerung |
|---|---|---|
| Anmeldungen | 3, davon 1 bestätigter Hauptadmin | 0, zuvor 1 ohne Hauptadmin-Zuordnung |
| Firestore | 26 Hauptcollections, 3 Profile, 1 zugeordneter Avatar, 2 Avatar-Löschmarkierungen | 2 Hauptcollections, kein Nutzerprofil |
| Diskussionen | 2 Kommentare bzw. Antworten, 0 zurückgehalten | Bereits vor der Leerung 0 und 0 |
| Firebase-App-Bucket | 28 aktive Objekte, davon 16 unter `avatars/`, 11 unter `mediaOfferPreviews/`, 1 unter `users/` | 0 aktive Objekte |
| Wiederherstellbare Storage-Objekte | 76, davon 35 Avatarobjekte, 6 Angebotsvorschauen, 33 geschützte Bereinigungskopien und 2 Nutzerobjekte | 0 |
| Pinecone vor dem Verschwinden der Nutzerzuordnungen | 4 FAQ-Vektoren und 1 persönlicher Vektor zum selben noch zugeordneten Dev-Avatar | Keine Treffer für die geprüften Prod-Zuordnungen |

Der Hauptadmin tritt in zwei von drei Dev-Einträgen unter `adminCreditGifts` als Aussteller auf, in keinem als Empfänger. Diese Einträge können Daten der Empfänger enthalten. Sie gehören nicht pauschal zum geschützten Adminprofil. Eine Dev-Kampagne bzw. Landingpage war unter `ownerCampaigns` vorhanden. Die Zuordnung ihrer Inhalte ist von den App-Vorlagen getrennt. Der Kontoschutz und die Bereinigung personenbezogener Inhalte sind getrennt zu prüfen.

Die beiden Projekte haben jeweils nur die Firestore-Datenbank `(default)`. In den Abfragen waren keine Firestore-Sicherungen gelistet, die zeitpunktgenaue Wiederherstellung war deaktiviert und die Versionsdauer betrug eine Stunde. Die App-Buckets melden sieben Tage Wiederherstellbarkeit. Das späteste gemeldete Ablaufdatum der ursprünglichen 76 Objekte war der 03.01.2027, 15:18 UTC. Neue Löschungen können die letzte Frist verschieben. Auch die beiden App-Engine-Buckets je Projekt zeigten bei der Abfrage keine aktiven Objekte auf der obersten Ebene und keine Präfixe.

## Abgleich in Firestore

| Einordnung | Tatsächlich beobachtete Hauptcollections |
|---|---|
| App-Zustand in Dev | `serverSecrets/privateVideoCacheV1`, `campaignSettings/principal` |
| Technische Fortschritts- und Revisionsdaten | `maintenance`, `maintenanceJobs`, `publicAvatarDirectory`, `campaignArtistIndex`. Veraltete Fortschrittszeiger auf bereits entfernte Daten gesondert beurteilen. |
| Profile, Inhalte, Kopien und Verzeichnisse | `users`, `avatars`, `avatarUserChats`, `ownerStorage`, `ownerStorageObjects`, `slugs`, `publicAvatarNameSearch`, `videoPreviewSources` |
| Kampagnen, Einladungen und Verweise | `campaignApplications`, `campaignArtistDirectory`, `campaignArtistFavoriteState`, `campaignBookmarks`, `creatorLandingStatus`, `ownerCampaigns`, `ghostShareLinks`, `ghostShareSources` |
| Abrechnung, Vorgänge und Nachweise | `adminCreditGifts`, `agentAdsMonths`, `avatarTrainingPayments`, `avatarTrainingSlots`. Personenbezug, laufende Vorgänge und erforderliche Belege getrennt beurteilen. |
| Prod nach der gemeldeten Leerung | `accountErasures` enthielt einen abgeschlossenen Löschauftrag mit Kontobezug. `maintenanceJobs/videoPreviewBackfillV2` ist ein automatisch angelegter Wartungsstand. |

Die beiden letzten Einträge haben verschiedene Aufgaben. Der Auftrag bleibt über die frühere Konto-ID referenzierbar. Der Videodienst prüft seinen Arbeitsstand jede Minute und kann ihn auch bei leerem Medienbestand neu anlegen. Daher ist die Zielgröße die Zahl verbliebener Nutzerinhalte und personenbezogener Verweise, nicht die Zahl technischer Collections.

## Reihenfolge bei späterer, gesonderter Freigabe

1. Je Projekt unmittelbar vor dem Abgleich die Anmeldungen, geschützten Rollen und aktiven Aufträge erneut prüfen. Kein pauschales Löschen der Dokumente, die noch zur Zuordnung von Medien, Verkäufen, Abos oder Speicherzielen gebraucht werden. Keine Löschaktion gegen das Hauptkonto. Die Projekte getrennt abnehmen.
2. Bereits vom Nutzer gestartete Kontolöschungen bis zum Endstatus abgleichen. Laufende Aufträge und Nebenwirkungen abwarten. Bei offenen Käufen, Verkäufen, Auszahlungen, Datenübernahmen, externen Trainings oder fehlender Zuordnung die betroffenen Daten getrennt klären. Keine automatischen Beleg- oder Providerlöschungen aus diesem Plan ableiten.
3. Für einen vollständigen Inhaltsreset auch Untercollections mit fehlendem Elterndokument prüfen. Besonders `community/*/threads`, `heldComments`, `receipts`, `viewers/*/hearts`, `commentReports`, Chats, Antworten, Kampagnenentwürfe und Übersetzungen sowie persönliche Daten unter einem behaltenen Konto abgrenzen. Die reguläre Kontolöschung erhält Kommentartexte und kann Profilreste, Geschäftsbelege und Löschmarkierungen hinterlassen. Löschbelege vor einer Bereinigung auf ihre Schutzfunktion bei verspäteten Ereignissen prüfen.
4. Die App-Buckets einschließlich alter und abgeleiteter Dateien abgleichen. Neben dem Nutzer- und Avatarpräfix gehören Vorschauen mit abgeleiteten Schlüsseln, Fanmedien, Chatdateien, Trainingsdateien, Kaufkopien, Kampagnenmedien und temporäre Kopien in die Prüfung. Öffentliche App-Ressourcen, Logos und Rechtstexte schützen. Aktive und wiederherstellbare Objekte separat zählen.
5. Im gemeinsamen Pinecone-Index nur eindeutig zugeordnete persönliche und avatarbezogene Daten sowie FAQ-Bereiche prüfen. Die ursprüngliche Zuordnung umfasst zwei Bereiche mit zusammen fünf Vektoren. Unbekannte oder neue Treffer, andere Projekte und globale Inhalte ausnehmen. Externe Stimmklone, Avataranbieter und Anzeigenplattformen separat prüfen, soweit für die betreffenden Nutzer verwendet. Deren Bestände wurden nicht direkt abgefragt.
6. Abschließend erneut gegen Anmeldung, Firestore einschließlich Untercollections, aktive Storage-Objekte, wiederherstellbare Dateien und Pinecone abgleichen. Eine leere Anzeige oder ein Auftrag im Zustand `done` belegt keine vollständige Entfernung. Keine Zusage einer vollständigen Löschung bei ungeprüften Beständen, offenen Fristen oder personenbezogenen Resten. Die Schutzdaten und die Funktionsfähigkeit des Adminzugangs separat bestätigen.

## Belege im Projekt

- [Hauptadmin und Rollen](../../functions/src/campaignCatalog.ts) und [Schutz des Hauptkontos](../../functions/src/avatarDeletion.ts)
- [Kontolöschung und Abschluss](../../functions/src/accountErasure.ts), [beibehaltene Kommentartexte](../../functions/src/commentErasure.ts) und [Trainingseinträge](../../functions/src/avatarTraining.ts)
- [FAQ-Zuordnung](../../functions/src/knowledgeIndex.ts), [persönliche und globale Wissensbereiche](../../functions/src/pinecone_service.ts)
- [Dateipfade](../../storage.rules), [Angebotsvorschauen](../../functions/src/mediaPricing.ts) und [Wartungsstand für Videos](../../functions/src/videoPreviewJobs.ts)
