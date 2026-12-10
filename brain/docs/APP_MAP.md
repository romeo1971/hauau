# Hauau · App-Karte und Bedienkatalog

**GO LIVE 0.1 · 10. Dezember 2026.** Für Home, Avatar-Hero, Aktionssymbole, Wischen und Favoriten gilt der aktualisierte [Bedienkatalog mit Release-Commit](APP_AKTIONEN_EINSTIEG.md#go-live-01). Die folgende Bestandsaufnahme beschreibt den damaligen Stand vom November.

**Quellstand der Prüfung: 23. November 2026.** Die App hat vier Haupttabs. Eine Avatar-Seite, das persönliche Konto, die Verkaufsmedien und die persönliche Sammlung haben jeweils eigene Daten und Bedienwege. Die vier verlinkten Kapitel beschreiben die Ansichten bis zu ihren Formularen, Dialogen, Overlays und Hintergrundaktionen. Sie geben an, wer die Aktion auslösen kann, was sie liest oder schreibt, welcher Zustand danach sichtbar wird und wo der Code Grenzen setzt.

| Was wir diskutieren wollen | Wo der entsprechende Bedienweg steht |
|---|---|
| Was sieht jemand beim ersten Besuch, beim Entdecken, nach der Anmeldung und in der eigenen Sammlung? | [Einstieg, Explore, eigene Avatare, Favoriten, Moments und Book of Life](APP_AKTIONEN_EINSTIEG.md) |
| Wie bestücken wir eine Avatar-Persönlichkeit, welches Wissen kommt an, und wie laufen Gespräch, Stimme und Livevideo? | [Avatar-Editor, Medien der Persona, Social Media, Fakten, Stimme, Live und Chat](APP_AKTIONEN_AVATAR.md) |
| Welche Medien lassen sich anbieten, wann tauchen sie auf, wer kann sie annehmen und was wird gebucht? | [Galerie, Preise, Playlist, Zeitplan, Timeline, Vorschau und Erwerb](APP_AKTIONEN_MEDIEN.md) |
| Wie funktionieren Konto, Credits, Karten, Verkäufer-Onboarding, Belege und die eigenständigen Web-Seiten? | [Profil, Zahlungswege, Recht, Support, Diagnose und weitere Ansichten](APP_AKTIONEN_KONTO_WEB.md) |

**Nachweisgrenze.** „Erreichbar“ bezeichnet eine Verbindung im gebauten Widgetbaum, im Router oder in einer verlinkten HTML-Seite. Eine registrierte Route kann ohne Menüeintrag existieren. Eine Methode kann vollständig implementiert sein und trotzdem keinen Aufrufer in der sichtbaren Ansicht haben. Die Prüfung umfasst Flutter, Web und die zugehörigen lokalen Dienste, Functions und Rules. Bildschirmdarstellung auf Geräten, installierte Regeln, produktive Datensätze, Providerantworten, Zahlungen und Auszahlungen wurden nicht live verifiziert.

## Vom App-Einstieg zur einzelnen Ansicht

Der reguläre Root öffnet nach der hostabhängigen Zugangsprüfung und dem Auth-Stream den AuthScreen oder die Home-Hülle. Home hält Explore, eigene Avatare, Favoriten und persönliche Moments in einem Stack. Das eigene Profil im Drawer öffnet den Bearbeitungsbildschirm direkt. Der öffentliche Slug und die eigenständigen Routen bauen ihre jeweiligen Widgets separat. Das erklärt, weshalb zwei ähnlich benannte Ziele unterschiedliche Bedienelemente haben. [Root und Router](../../lib/main.dart#L420) · [Home](../../lib/screens/home_navigation_screen.dart#L195) · [Drawer](../../lib/widgets/app_drawer.dart#L78)

Die folgende Tabelle enthält die 28 benannten Einträge aus `MaterialApp.routes` und anschließend den dynamischen Slug. Der Root `/` entsteht über `home`. Direkt konstruierte Unterseiten wie der Asset-Picker, die Transaktionsliste und der editierbare Profilbildschirm werden in den Bedienkapiteln bei ihrem tatsächlichen Aufrufer beschrieben. [Registrierung](../../lib/main.dart#L420)

| Route | Ziel / Zweck | Übergabe und Folgebeziehungen |
|---|---|---|
| `/home` | `HomeNavigationScreen` | Hauptnavigation mit optionalem Starttab im Konstruktor. |
| `/embed` | `_EmbedAvatarPage` | Liest Avatar-ID aus der Browser-URL, fordert Anmeldung und übergibt die ID an Avatar-Details im Embed-Modus. |
| `/explore` | `ExploreScreen` | Öffentliche Avatar-Entdeckung. |
| `/favorites` | `FavoritesScreen` | Favoriten des Nutzers. |
| `/profile` | `UserProfilePublicScreen` | Foto, Name und E-Mail des aktuellen Auth-Kontos sowie Logout. |
| `/avatar-upload` | `AvatarUploadMemoriesScreen` | Separater Erinnerungsupload für Medien und Text. Ein Menüeinstieg ist im regulären Ablauf nicht belegt. |
| `/avatar-details` | `AvatarDetailsScreen` | Avatar bearbeiten. Akzeptierte Argumente und Web-Ersatz stehen im Editor-Kapitel. |
| `/avatar-chat` | `AvatarChatScreen` | Chat mit Avatar. Home kann ihn auch als Overlay öffnen. |
| `/avatar-list` | `HomeNavigationScreen(initialIndex: 1)` | Alias für Tab „Meine Avatare“. |
| `/credits-shop` | `CreditsShopScreen` | Credits über Stripe-Checkout erwerben. |
| `/payment-overview` | `PaymentOverviewScreen` | Kontostand, Einstieg in Shop und Transaktionen. |
| `/seller-sales` | `SellerSalesScreen` | Registrierte Verkaufsübersicht ohne belegten Menüeinstieg. |
| `/payment-methods` | `PaymentMethodsScreen` | Registrierte Kartenverwaltung ohne belegten Menüeinstieg. Hinzufügen endet nach dem SetupIntent in einem Hinweisdialog. |
| `/media-gallery` | `MediaGalleryScreen` | Erwartet Map mit `avatarId`, optional `fromScreen`. |
| `/playlist-list` | `PlaylistListScreen` | Erwartet `avatarId`, optional `fromScreen`. |
| `/playlist-edit` | `PlaylistSchedulerScreen` | Erwartet ein `Playlist`-Objekt für Wochenplan, Sondertermine und Zielgruppen. |
| `/playlist-timeline` | `PlaylistTimelineScreen` | Erwartet ein `Playlist`-Objekt für Medienreihenfolge und Abspielparameter. |
| `/bol` | `BolScreen` | Erwartet `avatarId`, optional `fromScreen`. Zeigt die Book-of-Life-Entscheidungen für diesen Avatar. |
| `/moments` | `MomentsScreen` | Persönliche Sammlung gespeicherter/gekaufter Momente. |
| `/shared-moments` | `MomentsScreen` | Kompatibilitätsalias für dieselbe Moments-Ansicht. |
| `/media/checkout` | `_MediaCheckoutPage` | Stripe-Rückkehr, erhält URI/Sessionkontext für Medienkauf. |
| `/avatar-review-facts` | `AvatarReviewFactsScreen` | Erwartet `avatarId`, optional `fromScreen`. Zeigt ausstehende, freigegebene und abgelehnte Fakten mit den jeweiligen Aktionen. |
| `/legal-terms` | `TermsWidget` | Nutzungsbedingungen im App-Layout. |
| `/legal-imprint` | `ImprintWidget` | Impressum. |
| `/legal-privacy` | `PrivacyWidget` | Datenschutzerklärung. |
| `/firebase-test` | `FirebaseTestScreen` | Diagnose-/Testoberfläche, vom Drawer erreichbar. |
| `/avatar-creation` | `AvatarCreationScreen` | Avatar-Grunddaten anlegen. |
| `/language` | `LanguageScreen` | Sprachwahl. |
| `/avatar/<slug>` | `PublicAvatarEntryScreen` via `onGenerateRoute` | Öffentlicher Slug wird aufgelöst und als einzelner Avatar im Explore-Kontext dargestellt. |

## Ansichten, die über einen Aufrufer statt einen Routennamen erreichbar sind

| Aufrufer | Was tatsächlich erscheint |
|---|---|
| Root und Home | Der Root zeigt die Zugangseingabe, Ladeanzeige, Anmeldung oder die Home-Hülle. Auf Web und macOS zentriert der gemeinsame Rahmen die App mit höchstens 430 logischen Pixeln Breite. Native mobile Plattformen zeigen das Kind direkt. [Zugangsprüfung](../../lib/widgets/password_gate.dart) · [Auth-Gate](../../lib/auth_gate.dart) · [Rahmen](../../lib/widgets/responsive_content_wrapper.dart) · [Layoutbreite](../../lib/theme/app_layout.dart) |
| Menüprofil und Zahlungsübersicht | Der Drawer öffnet den [Profileditor](../../lib/screens/user_profile_screen.dart), die Zahlungsübersicht die [Transaktionsliste](../../lib/screens/transactions_screen.dart). Der Profileditor enthält Verkäufer-Onboarding und Dashboard. Das Ziel der Route `/profile` ist die einfachere Profilkarte. [Kontobedienung](APP_AKTIONEN_KONTO_WEB.md) |
| Avatar-Chat und Moments | Ein Lesezeichen öffnet [Hero Chat](../../lib/screens/hero_chat_screen.dart). Die persönliche Sammlung öffnet den [MomentViewer](../../lib/widgets/moment_viewer.dart). Die Vorschau im zeitgesteuerten Chatangebot ist ein separates [Medienoverlay](../../lib/widgets/media/timeline_media_overlay.dart). |
| Timeline-Editor und Explore | Der Editor öffnet den [Asset-Picker](../../lib/screens/playlist_media_assets_screen.dart). Explore öffnet die [Angebotsliste](../../lib/widgets/timeline_items_sheet.dart). Dieselbe Datei kann hier einmal zur Playlist-Verwaltung und später zur Kaufentscheidung erscheinen. [Verhalten beider Ansichten](APP_AKTIONEN_MEDIEN.md) |
| Eigenständiger Slug, Landing und Embed | Der [Slug-Einstieg](../../lib/screens/public_avatar_entry_screen.dart) zeigt den öffentlichen Einzelavatar in Explore. Die [Landing-Seite](../../web/landing.html) baut einen iframe. Die benannte Embed-Route führt bei Anmeldung in die Avatar-Details. Die von der eigenen Liste kopierte Embed-Adresse hat wiederum eine andere Form. [Linktypen und Übergaben](APP_AKTIONEN_EINSTIEG.md) |
| Weitere vorhandene Screens | Welcome, MainNavigation, AvatarEditor, DebugAuth, CreditsUsage, LegalPage, SonicVideo und SunrizaContent haben keinen belegten Einstieg aus dem regulären Widgetbaum. Der Katalog führt für jeden die intern vorhandenen Aktionen auf. Der Erinnerungsupload hat dagegen eine registrierte Route. [Erreichbarkeit und Bedienung pro Screen](APP_AKTIONEN_KONTO_WEB.md) |

## Was beim Bestücken wo ankommt

| Inhalt oder Einstellung | Eingabeort und Zeitpunkt | Wirkung für das Publikum und offene Entscheidung |
|---|---|---|
| Marke, Einstieg und Sprache | Intro, Logo, Flaggen, Übersetzungen und Hilfetexte liegen im App-/Webbestand. Die Sprache wählt jeder Nutzer selbst. | Der Einstieg vor dem Login unterscheidet sich vom öffentlichen Avatar-Link. Für Markenmaterial, Startsprache und Textfreigabe beide Einstiege berücksichtigen. [Einstieg und Web](APP_AKTIONEN_EINSTIEG.md) · [Web-Seiten](APP_AKTIONEN_KONTO_WEB.md) |
| Öffentliche Avatar-Karte | In der eigenen Liste Veröffentlichung schalten. In Details Namen einzeln freigeben, Hero, weitere Explore-Bilder und Slug pflegen. | Explore zeigt das erste Bild und ausdrücklich freigegebene Folgebilder. Die Suche setzt Namen separat zusammen. Festlegen, welche Identität, Bilder und Suchtreffer ein Besucher sehen soll. [Explore und Suche](APP_AKTIONEN_EINSTIEG.md) |
| Gespräch und Stimme | Pro Avatar Grußtext, Rolle, Freitext/Wissensdateien, freigegebene Fakten, Stimme und Parameter pflegen. | Ein geschriebener Gruß, semantisch gefundenes Wissen und hörbare Ausgabe entstehen auf verschiedenen Wegen. Der Besitzer speichert Wissen unter seiner UID. Der Chat sendet die UID des Gesprächspartners. Einen Referenzdialog für den Besitzer und einen für ein eigenes Besucherkonto gesondert beurteilen. [Editor und Chat](APP_AKTIONEN_AVATAR.md) |
| Darstellung im Chat | Hero-Bilder und deren Zeiten, Hero-Video, Dynamics, Lipsync und gegebenenfalls Live-Agent konfigurieren. | Die Chat-Bildzeiten gelten unabhängig von den zwei Sekunden in Explore. Bei Livevideo entscheidet die Verfügbarkeit der Quelle über Remote-Video, lokales Video oder Bild. So lässt sich für jeden Avatar festlegen, welcher Einstieg auch ohne Liveverbindung verständlich sein soll. [Bildfolge, Stimme und Live](APP_AKTIONEN_AVATAR.md) |
| Social Media | Instagram erhält eine Profiladresse, TikTok, LinkedIn und X erhalten geordnete Beitragslisten. | Das Explore-Menü prüft den Verbindungsstatus und passende Daten. Instagram öffnet das Profil, die anderen drei Dienste zeigen zunächst die bestückten Beiträge. [Pflege](APP_AKTIONEN_AVATAR.md) · [Besucheransicht](APP_AKTIONEN_EINSTIEG.md) |
| Verkaufs- und Gratismedien | Datei, Vorschaubild/Cover, Tags und Preis im richtigen Galerietyp anlegen. Dann im Playlist-Picker zuordnen und einen aktiven Timeline-Eintrag platzieren. | Ein Hero-Bild oder eine Clone-Stimmprobe erscheint dadurch noch nicht als Angebot. Die Galerie schließt solche Einträge aus. Ein Pool-Eintrag allein löst kein Angebot aus. Das Preisfeld des einzelnen Mediums, die Galeriedarstellung und der Erwerbsdialog sind getrennte Prüfstellen. [Galerie und Timeline](APP_AKTIONEN_MEDIEN.md) |
| Zeitpunkt und Publikum | Im Scheduler Wochentage, Zeitfenster, Sondertermine und Zielgruppen pflegen. Im Timeline-Editor Reihenfolge und Minuten setzen. | Die aktiven Leser in Explore und Chat filtern nach Wochentag und aktivem Eintrag. Für Zeitfenster, Sondertermine und Zielgruppen ist dort keine entsprechende Prüfung verdrahtet. Die lokalen Firestore-Regeln binden den Playlistzugriff zudem an Besitz oder Zuordnung. Ein öffentlicher Avatar allein reicht für diese Besucheransicht nicht. [Editor, Leser und Zugriffsregeln](APP_AKTIONEN_MEDIEN.md) |
| Erwerb, Sammlung und Abrechnung | Gratis, Credits oder Karte hängen vom Einstieg, Medienpreis, Kontostand und Verkäuferstatus ab. | Explore-Sammelannahme, Chat-Creditkauf und Stripe-Rückkehr haben unterschiedliche Buchungsschritte. Für das konkrete Angebot sind sichtbare Datei, Saldo, Käuferbeleg und Verkäuferbuchung jeweils eigene Ergebnisse. BOL bildet gezeigte/abgelehnte Entscheidungen ab. Persönliche Moments bilden gespeicherte oder erworbene Dateien ab. [Erwerbswege](APP_AKTIONEN_MEDIEN.md) · [Buchungen](APP_AKTIONEN_KONTO_WEB.md) |
| Shopangebot, Recht und Kontakt | Paketkarten und Gebühr stehen im Client. Checkoutmodus steht in der Function. Pflichtangaben und Kontakttexte stehen sowohl in Flutter als auch in HTML. | Monats- und Jahreskarte sind als Abos beschriftet, der Server erstellt Einmalzahlungen. Das Flutter-Impressum und beide Web-Impressumsdateien enthalten Musterdaten. Die statische Supportseite existiert, der Drawer adressiert eine fehlende Flutter-Route. [Shop, Impressum und Support](APP_AKTIONEN_KONTO_WEB.md) |

## Daten und Verantwortlichkeiten hinter den Ansichten

| Speicher oder Dienst | Schreiber, Leser und Bedeutung |
|---|---|
| `avatars/{avatarId}` und `slugs/{slug}` | Eigene Liste und Details pflegen Identität, Sichtbarkeit, Bild-/Videolisten, Gruß, Training und Slug. Der öffentliche Einstieg löst den Slug auf. Explore filtert zusätzlich auf Veröffentlichung. [Avatar-Modell](../../lib/models/avatar_data.dart) · [Slug-Resolver](../../lib/screens/public_avatar_entry_screen.dart) |
| Avatar-Unterkollektionen für Bilder, Video, Audio, Dokumente und Social-Konten | Galeriemedien enthalten eigene IDs, URLs, Typ, Tags, Preis und ggf. Cover. Ein Teil der Media- und Hero-Information steht zusätzlich am Avatar. Social-Konten werden pro Avatar und Plattform gepflegt. [Medienmodell](../../lib/models/media_models.dart) · [Galerie](APP_AKTIONEN_MEDIEN.md) · [Social-Editor](APP_AKTIONEN_AVATAR.md) |
| `avatars/{avatarId}/playlists/{playlistId}` | Das Dokument enthält Zeitplan und Optionen. `timelineAssets` ist der Pool. `timelineItems` enthält die tatsächlichen Einträge und ihre Reihenfolge. Der ältere Bestand `items` hat weiterhin eigene Leser. Bestätigungen haben weitere Schreibpfade. [Playlist-Modell](../../lib/models/playlist_models.dart) · [Playlistdienst](../../lib/services/playlist_service.dart) |
| `users/{uid}` und `users/{uid}/avatars/{avatarId}/sharedMoments` | Profil, Favoriten, Verkäuferstatus und Guthaben liegen am Nutzer. Der zweite Pfad hält avatarbezogene Entscheidungen, die BOL gegen Medien auflöst. [Profilmodell](../../lib/models/user_profile.dart) · [Entscheidungsdienst](../../lib/services/shared_moments_service.dart) |
| `users/{uid}/moments`, `purchased_media`, `transactions` und `sales` | Sammlung, Kaufbeziehung, Buchungsbeleg und Verkaufsliste haben getrennte Modell- und Schreibwege. Die Sammlungsansicht kann bei leerem Moments-Bestand ältere Kaufdaten laden. [Sammlungsdienst](../../lib/services/moments_service.dart) · [Buchungen und Verkaufsanzeige](APP_AKTIONEN_KONTO_WEB.md) |
| `avatarUserChats/{uid}_{avatarId}/messages` | Verlauf und markierte Hero-Chat-Nachrichten sind nutzer- und avatarbezogen. Flutter und die primäre Chatfunktion haben jeweils eigene Schreibaufrufe für Nachrichten. [Chat-Client](../../lib/screens/avatar_chat_screen.dart#L3030) · [Chat-Function](../../functions/src/avatarChat.ts) |
| Faktenwarteschlange und Pinecone | Profil-/Dateitext und freigegebene Fakten werden für die semantische Suche aufbereitet. Die Vektorsuche unterscheidet persönlichen Avatar-Kontext und globale Treffer. Firestore-Dateireferenz, Review-Status und auffindbarer Vektor sind unterschiedliche Datenstände. [Memory-Übergabe](../../lib/screens/avatar_details_screen.dart#L7399) · [Vektorsuche](../../functions/src/pinecone_service.ts) · [Fakten-Backend](../../backend/app/main.py#L2958) |
| Firestore-/Storage-Regeln | Die im Repository hinterlegten Regeln unterscheiden öffentliche Avatar-Dokumente, zugeordnete Nutzer, Unterkollektionen und Dateien. Die allgemeinen Storage-Regeln erlauben das Lesen von Avatar-Dateien unabhängig vom Preis. Die verkürzte bzw. verpixelte Vorschau ist damit eine Eigenschaft der Oberfläche. Für die Bestückung mit exklusiven Originalen ist der Dateizugriff ein eigener Prüfpunkt. Zugriff auf eine öffentliche Avatarkarte sagt wenig darüber aus, ob ein fremdes Konto die zugehörige Timeline lesen kann. [Firestore](../../firestore.rules) · [Storage](../../storage.rules) |

## Welche Dienste hinter einer Bedienaktion stehen

| Aktion | Beteiligter Code und Abhängigkeiten |
|---|---|
| Konto, Sprache und Profil | Firebase Auth identifiziert das Konto. Firestore hält Profil, Sprache und Guthaben. Die App verwendet auch lokale Preferences für Auswahl und Zugangszustand. [Auth](../../lib/services/auth_service.dart) · [Sprache](../../lib/services/language_service.dart) |
| Wissen speichern, Fakten entscheiden und chatten | Flutter schreibt Inhalte und beauftragt Memory-Insert. Der bevorzugte HTTP-Chatpfad verwendet die Firebase-Function, die RAG-Suche mit Pinecone und Modellaufrufe verbindet. Bei unzureichendem Kontext kann die Suche zusätzliche Webquellen einbeziehen. Daneben existiert der Python-Chatpfad mit eigenen Regeln für Rollen, Fakten und Audio. [Chat](../../functions/src/avatarChat.ts) · [Retrieval](../../functions/src/rag_service.ts) · [Python-Chat](../../backend/app/main.py#L2332) |
| Stimme, Dynamics und Livevideo | ElevenLabs übernimmt Stimme/Cloning und Sprachsynthese. Dynamics liefert Videoausgaben, LiveKit den Raum/Remote-Track, BitHuman den Agenten. Der Orchestrator hat eigene Session-, Sprach- und Stopp-Endpunkte. Ob die konfigurierte Dienstkette antwortet, erfordert einen Laufzeittest. [Stimme](../../lib/services/elevenlabs_service.dart) · [Live-Zweig](../../lib/screens/avatar_chat_screen.dart#L368) · [Orchestrator](../../orchestrator/src/index.ts) |
| Hochladen, Vorschauen und Entfernen | Flutter schreibt Storage-Dateien und Medienmetadaten. Funktionen verarbeiten Vorschaubilder, Audiodaten, Video-Frames und verknüpfte Löschungen. Damit kann das sichtbare Ergebnis zeitversetzt eintreffen. [Galerie](../../lib/screens/media_gallery_screen.dart) · [Medien-Trigger](../../functions/src/index.ts) |
| Credits, Medienkauf, Auszahlung und Rechnung | Getrennte Stripe-Sessions für Guthaben und Medien, Creditkauf per Callable, Verkäufer-Onboarding über Connect. Rechnungserzeugung und PDF-Öffnung sind nachgelagerte Vorgänge. [Credit-Shop](../../functions/src/stripeCheckout.ts) · [Medienkarte](../../functions/src/mediaCheckout.ts) · [Medien-Credits](../../functions/src/mediaPurchase.ts) · [Connect](../../functions/src/stripeConnect.ts) · [Rechnung](../../functions/src/invoiceGenerator.ts) |

Weitere Vorgänge im Quellenbestand erklären, welche Arbeit nach einer sichtbaren Handlung noch aussteht.

- **Dienstnutzung und Medienkauf haben unterschiedliche Belege.** Der Dienst für kostenpflichtige Generierung prüft das Guthaben und bucht Verbrauch als `service_spent`. Der separate Medien-Creditkauf schreibt `credit_spent` und `credit_earned`. Der isolierte Verbrauchsscreen filtert auf den ersten Typ. [Dienstverbrauch](../../functions/src/index.ts#L1104) · [Medienkauf](../../functions/src/mediaPurchase.ts#L45) · [Verbrauchsanzeige](../../lib/screens/credits_usage_screen.dart#L27)
- **Ein Upload hat mehrere Verarbeitungsschritte.** Für Bilder, Video, Audio und Dokumente gibt es eigene Trigger für Vorschaudaten. Frameauswahl und Trimmen sind zusätzliche Aufträge. Dokumentverarbeitung für die semantische Suche hat einen eigenen Serverhandler. Galerie-Dokument, verkäufliche Datei und ein vom Chat gefundener Wissensabschnitt können deshalb unabhängig vorliegen. [Vorschau-Trigger](../../functions/src/index.ts#L873) · [Frameauswahl](../../functions/src/index.ts#L1830) · [Trimmen](../../functions/src/index.ts#L1919) · [Dokumentverarbeitung](../../functions/src/index.ts#L1378)
- **Social-Vorschaubilder und eingebettete Beiträge kommen aus unterschiedlichen Quellen.** Die App hält manuelle URLs. Die zugehörigen Funktionen unterstützen Thumbnail oder Prefetch, die WebView öffnet das Profil oder lädt den Beitrag vom jeweiligen Anbieter. Ein sichtbares Vorschaubild belegt keine erfolgreiche Wiedergabe des Beitrags. [Instagram](../../functions/src/instagram_thumb.ts) · [TikTok](../../functions/src/tiktok_prefetch.ts) · [LinkedIn](../../functions/src/linkedin_thumb.ts) · [X](../../functions/src/x_thumb.ts) · [Aufruf im Feed](../../lib/screens/explore_screen.dart#L1099)
- **Web-Installation und Sprachaufnahme besitzen eigene Ressourcen.** App-Name, Startdarstellung und Icons für die Installation stehen im Webmanifest. Flutter-Logo und Intro stammen aus App-Assets. Der Web-Einstieg lädt einen separaten Browserrecorder. Der native Chat-Stopp sendet die aufgenommene Datei an Whisper. [Webmanifest](../../web/manifest.json) · [Web-Einstieg](../../web/index.html#L55) · [Browserrecorder](../../web/stt_recorder.js) · [Native Transkription](../../lib/screens/avatar_chat_screen.dart#L2937)

## Abdeckung und Verwendung

Die vier Bedienkapitel enthalten 147 Tabellenzeilen zu Bedienwegen und Zustandswechseln. Zusammengehörige Schritte wie Öffnen, Auswählen, Bestätigen und Abbrechen sind in einer Zeile zusammengefasst. Der redaktionelle Abgleich hat alle 28 registrierten Routennamen im Routenverzeichnis, den dynamischen Slug und alle 378 lokalen Quellen- und Querverweise bestätigt. Geprüft wurden die Existenz der Zieldateien und die Gültigkeit der referenzierten Zeilennummern im untersuchten Arbeitsstand.

Die vier Bedienkapitel ordnen alle 36 Dart-Dateien in `lib/screens/` einem Einstieg, einer aufgerufenen Unteransicht oder einem isolierten Screen zu. Eingebettete Oberflächen aus `main.dart`, `lib/widgets/` und `web/` stehen bei der Handlung, die sie auslöst. Für Fragen zur Bestückung ist jeweils die Spalte zur tatsächlichen Wirkung maßgeblich. Ein dort ausgewiesener offener Laufzeitpunkt bleibt bis zu einer Prüfung mit passender Rolle, Plattform und Datenbasis offen.
