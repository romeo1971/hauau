# hauau · Zeilenprotokoll vom 27. Dezember 2026

[Entscheidung und vollständige Befundliste](2026-12-27_hauau_waechter_nachpruefung.md) · [Vorheriger Prüfumfang](2026-12-26_hauau_livegang_pruefumfang.md)

**1.196 Textdateien, 362.737 Zeilen.** Jede Zeile von der ersten bis zur letzten fiel in die technischen Prüfungen. Die fachliche Prüfung der Wächter verfolgt konkrete Abläufe. Sie belegt keine manuelle fachliche Abnahme jeder Einzelzeile. Dieser Nachweis trennt diese beiden Prüftiefen.

Die 1.186 Pfade des vorigen Laufs wurden vollständig wiedergefunden. Sie umfassen jetzt 361.614 Zeilen, bei 150 dieser Pfade änderte sich die Zeilenzahl. Weitere zehn Texte mit 1.123 Zeilen sind im Umfang enthalten. Änderungen ohne Änderung der Zeilenzahl lassen sich aus diesem Vergleich allein nicht erkennen. Der aktuelle Stand enthält generierte Ausgaben, Plattformcode, Tests, Vorlagen, Sprachkataloge, Lizenztexte, Leerzeilen und Kommentare. Die Summe misst keinen Umfang fachlich unabhängiger Logik.

Prüfsumme der nach Pfad sortierten Ausgabe von `shasum -a 256` im Projektstamm, jeweils relativer Pfad, zwei Leerzeichen zwischen SHA-256 und Pfad und ein Zeilenumbruch je Eintrag

`6a8b48a1d5b5ca57d16527e3e3930b9ba6fe050b40c58b8574afb4829d36f8e2`

## Prüfungstiefe

| Primäres Verfahren | Dateien | Zeilen |
|---|---:|---:|
| Dart-Analyzer | 366 | 155.795 |
| JS-Syntax | 333 | 98.046 |
| JSON | 66 | 41.712 |
| TypeScript | 158 | 28.485 |
| Python-AST | 81 | 16.875 |
| Textkontrolle | 95 | 9.804 |
| HTML-Parser | 24 | 5.119 |
| Apple-Format | 12 | 1.859 |
| CSS-Parser | 9 | 1.510 |
| Shell-Syntax | 23 | 1.124 |
| Regelprüfung | 2 | 981 |
| XML | 16 | 766 |
| TS-Syntax (Kopie) | 1 | 231 |
| Ruby-Syntax | 2 | 197 |
| Swift-Parser | 6 | 127 |
| JSON mit Kommentaren | 1 | 77 |
| JS-Vorlage | 1 | 29 |
| **Gesamt** | **1.196** | **362.737** |

- Jede der 1.196 Dateien wurde vollständig für Zeilenzählung, Prüfsummen und Textkontrollen gelesen. Die Prüfungen erfassten auch Zeilen ohne Code. Keine Treffer für die geprüften Konfliktmarkierungen am Zeilenanfang, Steuerzeichen oder bidirektionalen Textsteuerungen. Offene Implementierungsvermerke stehen unter anderem in `backend/bithuman_livekit_agent.py:80` und `backend/liveportrait_stream_server.py:26,85,100`. Für die 95 Dateien mit Textkontrolle fehlt eine eigene sprachspezifische Vollprüfung. Darunter sind native Dateien, Konfigurationsdateien, Paketlisten, Dockerdateien und Lizenztexte.
- `dart analyze --format machine lib test tools` ergab 0 Fehler, 42 Warnungen und 174 Hinweise. Zusätzlich wurden alle 366 Dart-Dateien explizit mit `dart format --output=none` eingelesen. Es wurde keine Formatierung geschrieben. Die Dateitabelle nennt mit W und I die Zeilen der Warnungen und Hinweise. Die Warnungskennungen stehen darunter.
- Drei TypeScript-Projekte liefen mit `tsc --noEmit --listFiles` ohne Projektfehler. Alle 158 Quellpfade wurden mit der Compilerliste abgeglichen. Der verschärfte Zusatzlauf für Functions mit weiteren Warnungen meldete den ungenutzten Parameter `data` in `functions/src/paymentMethods.ts:24`. Die TypeScript-Kopie wurde separat von esbuild gelesen.
- `node --check` akzeptierte alle 333 JavaScript-Dateien einschließlich 159 erzeugter Ausgaben. Die Bootstrap-Vorlage wurde nach Ersetzung der drei Flutter-Platzhalter separat geprüft. Der zusätzliche diagnostische Lauf mit TypeScript `--allowJs --checkJs --noResolve` meldete viele nicht aufgelöste Importe, globale Browsernamen und Typkonflikte. Er ist kein bestandener Typcheck. Der Abgleich mit den Startskripten zeigte unter anderem die Definition von `avatarPlayback` in `web/avatar-playback-v1.js:2` und von `avatarStartupScope` in `web/index.html:888`. Die Zuweisung an Konstanten in `functions_memory/lib/memoryApi.js` ist dagegen im Quelltext bestätigt.
- 81 Python-Dateien liefen einzeln durch den AST-Parser. 23 Shell-Dateien wurden mit `bash -n` ohne Ausführung geprüft. Für sechs Swift-Dateien, zwei Podfiles, zwölf Apple-Formate, 16 XML-Dateien und 66 JSON-Dateien liefen Syntax- beziehungsweise Strukturprüfungen. Die Realtime-Database-Datei wurde nach Ausblenden der Kommentarzeilen als JSON geprüft. Firestore mit 55 und Storage mit 11 Regelblöcken wurden textuell und entlang ausgewählter Rechteflüsse geprüft. Es gab in dieser Runde keinen Emulatortest der Regeln.
- 24 HTML-Dateien durchliefen den HTML-Parser. Die zweite Prüfung mit `xmllint --html --nonet` lieferte 231 Meldungen in zwölf Dateien, etwa zu modernen Elementen und HTML in eingebettetem JavaScript. Keine HTML5-Freigabe. 27 einfache eingebettete Skripte wurden als getrennte Blöcke von Node geprüft. Fünf weitere JSON- und Importmap-Blöcke waren lesbar. Die neun CSS-Dateien liefen einzeln durch esbuild.
- Die dynamischen Prüfungen liefen mit isolierten Abhängigkeiten. 56 Node-Fälle aus `live_release_checks`, `campaign_downloads`, `media_credit_loss`, `campaign_checkout_session` und `x_thumb` bestanden. Die erste Python-Ansteuerung über Paketnamen fand die lokalen Module nicht. Mit explizitem Testverzeichnis bestanden 6 Fälle aus `memory_query_health_test.py` und 22 aus `chat_turn_protocol_test.py`. Keine vorherigen Testergebnisse eingerechnet.
- 481 verschiedene wörtliche Schlüssel aus Dart-Aufrufen der Form `.t(…)` wurden mit 36 Sprachkatalogen und der Vorlage abgeglichen. Deutsch und Englisch enthalten alle 481. Im französischen Katalog fehlen 28, bei den 33 weiteren Sprachfassungen jeweils 42 und in der Vorlage 33. Bei geladenem englischem Katalog greift der Ersatz. Dynamisch zusammengesetzte Schlüssel und Übersetzungsqualität sind damit ungeprüft.
- Von 71 separat untersuchten Bildkandidaten lieferten 70 Abmessungen. Drei iOS-Startbilder sind 1 × 1 Pixel groß. Die frühere Datei `assets/sunriza_complete/images/mmb_promo_banner_1.jpg` enthält HTML. Ihre 55 Textzeilen wurden separat geprüft. Es wurde kein aktiver Verweis im Flutter-Paket festgestellt. Die Datei ist außerhalb der obigen Summe. Für zwölf MP4-Dateien und eine WebM-Testdatei wurden lokal Video-Streams erkannt. Ein Abspieltest fand nicht statt.
- Ausgeschlossen sind gesperrte Umgebungsdateien, Schlüssel und Zugangsdaten, operative Personen- und Nutzdaten, Protokolle, reine Ablagen und Datenexporte, Binärinhalte, installierte Abhängigkeiten, Build- und Cacheverzeichnisse, SDKs, virtuelle Umgebungen, automatisch erzeugte temporäre Plattformdateien, lokale Historie, Quellkarten, Symlink-Ziele, Dokumentation und Prüfberichte. Die Teamdateien und Anweisungen wurden separat berücksichtigt. Es gibt keine Aussage über den Inhalt dieser ausgeschlossenen Bestände oder über den veröffentlichten Stand.

## Schnittstellen

Der statische Pfadabgleich löste 2.729 lokale Verweise unmittelbar auf. Elf weitere Treffer betrafen vier Webverweise mit Versionsparametern, sechs relative Verweise innerhalb von Browser-Testseiten und eine zur Laufzeit ergänzte Sprachdatei. Die Verweise wurden im jeweiligen Kontext nachgeprüft. Daraus folgt keine Laufzeitgarantie. Aus den drei Dart-Einstiegen wurden 271 von 301 Bibliotheksdateien erreicht, aus dem Firebase-Einstieg 149 von 150 TypeScript-Dateien der Haupt-Functions. Die verbleibenden Dateien wurden mitgeprüft. Ein fehlender direkter Verweis beweist keine Entbehrlichkeit.

Der Vergleich umfasst 176 benannte Exporte einschließlich Hilfsfunktionen, 58 verschiedene direkte Dart-Namen und 18 im Web. Von 65 unterschiedlichen wörtlichen Aufrufen finden sich 62 in der Exportmenge. Die drei übrigen stammen aus unbenutzten Methoden der Transaktionsansicht. Die aktive Belegschaltfläche nutzt `ensureInvoiceFiles`. Eine Zuordnung benennt noch keinen bestätigten Aufruf in Dev oder Prod.

~~~text
D = Dart, W = Web, E = Exportname
--E  advanceWeeklyMediaMaintenance
D-E  annotateAvatarImage
--E  artistIndex
--E  authorizeLiveSpeech
DWE  avatarAccess
--E  avatarChat
D-E  avatarCommunity
--E  avatarMemoryInsert
DWE  avatarPreparedContent
--E  backfillAudioThumbsAllAvatars
--E  backfillAudioWaveforms
--E  backfillOriginalFileNames
--E  backfillThumbsAllAvatars
--E  backfillVideoDocuments
--E  backfillVideoPreviews
--E  buyMediaWithCredits
DWE  campaignMediaCheckout
DWE  campaignMediaDownload
--E  campaignWithdrawal
D-E  cancelMediaCheckout
D-E  chatAdPlacement
--E  checkCreditPackages
D-E  circleAction
--E  cleanAllAvatarsNow
--E  cleanStorageAndFixDocThumbs
--E  cleanupPrivateVoiceSample
--E  closeTimelineAds
--E  confirmChatSpeech
--E  confirmedCheckoutDetails
--E  copyMediaToMoments
D-E  createCardSetupCheckout
D-E  createConnectedAccount
D-E  createCreditsCheckoutSession
DWE  createMediaCheckoutSession
D-E  createPaidLiveAvatar
--E  createPaymentIntentWithCard
D-E  createSellerDashboardLink
--E  createSetupIntent
--E  createTalkingHeadJob
--E  creditsShopQuote
D-E  deleteOwnedAvatar
--E  deletePaymentMethod
D-E  disconnectSellerAccount
D-E  ensureInvoiceFiles
D--  ensureInvoiceForTransaction
--E  ensurePurchaseInvoice
--E  expireCreditsPackage
--E  expireFanVideos
--E  extractVideoFrameAtPosition
D-E  fanVideoAction
--E  fileChunks
D-E  finishHeroMp4
--E  fixVideoAspectRatios
--E  generateAvatarResponse
D-E  generateAvatarTraining
--E  generateInvoice
--E  generateLiveVideo
--E  generateMissingVideoThumbs
--E  generateVideoPreview
D-E  getAvatarBundleEditor
D-E  getCreditsCheckoutDetails
D--  getInvoiceAnchorStatus
DWE  getMediaOfferPreview
-WE  getMediaTimelineOffers
D-E  getMomentAvatarLabels
D-E  getPaidLiveAvatarStatus
D-E  getPaymentMethods
DWE  getPublicAvatars
D-E  ghostAvatarShare
DWE  ghostCashCheckout
D-E  ghostCreditOverview
-WE  ghostLabelAction
--E  ghostRelease
--E  gravityChatAd
--E  handleConnectedPayment
--E  handleMediaPurchaseWebhook
--E  healthCheck
--E  imageThumbnail
--E  importSettings
--E  indexAvatarFavoriteMembers
--E  indexOwnerAvatarList
--E  indexPrivateAvatarNames
--E  instagramThumb
--E  linkedinThumb
D-E  listAvatarFacts
D-E  listAvatarVoices
--E  llm
-WE  manageAccountErasure
-WE  manageAdConnections
D-E  manageAvatarMemoryFiles
D-E  manageCreditSubscription
-WE  manageLegalDeclarations
D-E  manageMediaMusicRights
D-E  manageStorageSubscription
--E  mediaCheckoutWebhook
D-E  moderateAvatar
D-E  normalizeCreditWallet
--E  notifyCampaignConsentChange
--E  notifyCampaignInvitationChange
--E  notifyPublicAvatarChange
--E  onCreditMediaStageExpired
--E  onGalleryUploadCancelled
--E  onHauauAccountDeleted
--E  onMediaCreateSetAudioThumb
--E  onMediaCreateSetAvatarImage
--E  onMediaCreateSetDocumentThumb
--E  onMediaCreateSetImageThumb
--E  onMediaCreateSetVideoThumb
--E  onMediaDeleteCleanup
--E  onMediaObjectDelete
--E  onMediaReplacementCleanup
--E  onMediaRevisionJobWrite
--E  onProfileVideoSourceChanged
--E  onTimelineAssetDelete
--E  ownerObjectDeleted
--E  ownerObjectFinalized
-WE  paidPromotion
D-E  prepareAccountDeletion
--E  prepareMediaPurchaseConfirmation
D-E  prepareOwnerAvatarList
--E  preparedChatContext
--E  processAccountErasure
--E  processCreditsPayment
--E  processDocument
--E  processPromotionCampaigns
DWE  promotionAction
DWE  purchaseMediaWithCredits
--E  queueReplacedVideoObject
--E  queueVideoPreview
--E  reconcileAbandonedGalleryUploads
--E  reconcileMediaSellerTaxRefund
D-E  recordMomentDownload
D-E  refreshSellerStatus
--E  releaseStalledLiveAvatarPayments
--E  removeChatMessageMemory
D-E  removePrivateVoiceSample
--E  requestSellerDisconnect
D-E  reserveOwnerStorage
--E  resolveReportedAuthor
--E  restoreAvatarCovers
--E  resumeAvatarMediaRevocation
--E  retireAvatarVoices
--E  retireProfileImage
--E  retryCampaignAdBookings
--E  retryMediaConnectSales
--E  retryPurchaseConfirmations
--E  retryWeeklyMediaMaintenance
--E  scheduledStorageClean
D-E  sellerWithdrawal
--E  sendPurchaseConfirmation
D-E  setAvatarBundle
--E  setDefaultPaymentMethod
D-E  setSellerDisclosure
--E  settleCreditsShopSession
--E  settleMediaConnectSale
D-E  spendServiceCredits
--E  startCampaignAdBooking
--E  startCreditsPackage
--E  stripeConnectWebhook
--E  stripeWebhook
--E  submitLegalDeclaration
-WE  suggestCampaignCandidates
--E  syncAvatarProfileKnowledge
--E  syncPreparedAnswer
--E  syncReviewedFact
--E  talkingHeadCallback
--E  talkingHeadStatus
--E  testTTS
--E  tiktokPrefetch
DWE  timelineAdAction
--E  transcribeAvatarAudio
--E  trimVideo
--E  tts
D-E  updateAvatarFact
D--  upgradeInvoiceForTransaction
--E  validateRAGSystem
D-E  verifyGalleryTrack
D-E  verifyMediaCheckoutReturn
--E  xThumb
~~~

## Dateien und geprüfte Zeilen

~~~text
Pfad	Zeilen	Verfahren	SHA-256	Dart-Diagnosezeilen
.firebaserc	1-5	JSON	613a3f12c91aec9adaa5c9bc0ace67f116ace3da232e28264b8f2172bf7a81ac	-
.gitignore	1-57	Textkontrolle	e3fbefd55e29c4d24caa43d6372f8771bfe7f988ca66e56dcb61c313099591c5	-
.metadata	1-45	Textkontrolle	ecfd5741b0552c047c3908adabbdee0e1f0fd9e0ba5ff7de670292d5c6008cd1	-
Makefile	1-9	Textkontrolle	d2cb248763aa16d98021354eabcf813c87165dd934cdfa6e2417e41a48f817f3	-
agent.dockerfile	1-26	Textkontrolle	7d7dd2908c4b6a03584b8ee4e91699b8fb59b68e9da4c671c988060965c569d1	-
agent.py	1-81	Python-AST	8c5353b48b891a5f5a1002951e96e8b5e300cfa6e70618899b98b2796d0cc415	-
analysis_options.yaml	1-33	Textkontrolle	aeba0e549fdd190535f8773bfaa81c8bcb71b8fd213810d36fc9a92dab6c8adb	-
android/.gitignore	1-14	Textkontrolle	b027c9de1011765c015e5819bf857c0d75bfcd0886fb01721c091159012e50f1	-
android/app/build.gradle.kts	1-114	Textkontrolle	a6eda810a9afe4c9b3054d42cc259c6e5d9d9494f3834358797a2e85a1268394	-
android/app/src/debug/AndroidManifest.xml	1-7	XML	30b0832ed8b92dfbd6ae2abfa939ccf26333d37600056b1572bd4a397a18a74b	-
android/app/src/main/AndroidManifest.xml	1-45	XML	d022f4d14e7deff6cba66ebbe04b64bbc93c341446bd51d6a0152f5ea48d1f9f	-
android/app/src/main/java/io/flutter/plugins/GeneratedPluginRegistrant.java	1-179	Textkontrolle	6e5e46cef99fb3b0bc7821b3731f9a587069836084fc6c68828bfee1f97b6567	-
android/app/src/main/kotlin/com/example/sunriza26/MainActivity.kt	1-5	Textkontrolle	b4f04587b13ebdb489a5e2f4a0c25714e556fa31a3fd5649649eb47b6d348130	-
android/app/src/main/res/drawable-v21/launch_background.xml	1-12	XML	7ca6d5cec2169c5a98661a119db23a6f3399c8fef2256ff04f3a642831282478	-
android/app/src/main/res/drawable/launch_background.xml	1-12	XML	94433756fe10005ddd6fc55cc5c0b1e9f3c10b66a08ceac795ece6713d34e28a	-
android/app/src/main/res/values-night/styles.xml	1-18	XML	8c5bad5152f217e837519f9c15211d19f39bd45f5f67faf6dd81cb4b299e518f	-
android/app/src/main/res/values/styles.xml	1-18	XML	937d7c82f539c72eb94fd3a3773f29b3d3fef1997213c92cb632298cedf4bda9	-
android/app/src/profile/AndroidManifest.xml	1-7	XML	30b0832ed8b92dfbd6ae2abfa939ccf26333d37600056b1572bd4a397a18a74b	-
android/build.gradle.kts	1-24	Textkontrolle	6a26dba2cb8dfba1e74f540b0d17a89d96c1301d3c3bfda14348bed257fddcba	-
android/gradle.properties	1-3	Textkontrolle	20c411ebbe5162992d16d170656ee19a9ffe0571e6c4d4c5a5314bb06da0a672	-
android/gradle/wrapper/gradle-wrapper.properties	1-5	Textkontrolle	4f0df93978f8c53f8995c6afcdecd9d290b5df35fa08f236163e8e5df8557c8e	-
android/gradlew	1-160	Shell-Syntax	ec56c02543666d92d9ac5ae7fcc48f88ce4de0deb8b7f9b39928ca46f68c1b2b	-
android/gradlew.bat	1-90	Textkontrolle	c13c6e91b9a517783976de213d46398c661ea9e17651376d7301e839eaedcc62	-
android/settings.gradle.kts	1-26	Textkontrolle	f822f8653a25b632ea3334473d8e9964e7d7da73e3ec33448f17e8600834b063	-
assets/community/avatar_panel_v3.html	1-2015	HTML-Parser	aef9bd94d2d217aec2dc7b066b20cb3ff22fc4f3562a305ed3a01af933bdcbd2	-
assets/fonts/OFL.txt	1-93	Textkontrolle	995c7199cab65954f545996326755daee7b63cc6b42b06c13da1f9502ab08a99	-
assets/lang/ar.json	1-797	JSON	517fca5dd69d6d8d7a081f0933c627b16a5a37efa4c0800742818186391695f7	-
assets/lang/bn.json	1-797	JSON	6ddcd02103554eab007d18af88f066e3833c558340e5394dcb30d6236f4ca14d	-
assets/lang/cs.json	1-797	JSON	9199adb872bdb1cdf3d1416b1818bc0ae97415b2329484e5b483f89175bb100a	-
assets/lang/da.json	1-797	JSON	e603d789fa1f7c1a96787bf7386d61edb2936e8e6a732d15c25f0d1d4ebbd41c	-
assets/lang/de.json	1-1183	JSON	367923c2a019da758fe68ce51273577246607a41f61b7c9b602157ba05123040	-
assets/lang/el.json	1-797	JSON	3c82a181ebfb78ca78e6f07f0a01ba826567318fc848e06e4f62ae9ff53cd3d9	-
assets/lang/en.json	1-1126	JSON	f358ce19c5d926d1b653bceff55447068549730720de152b8dc9e1da3ce4e58c	-
assets/lang/es.json	1-797	JSON	c913feb9ba6b5cccc497a252613129b4fe4975c386181e7b35255f3fe5fa6e07	-
assets/lang/fa.json	1-791	JSON	2dc659b075c8f7f90b700f1e084446c3266f0ed537d82d139dc487db210169c5	-
assets/lang/fi.json	1-797	JSON	9990ab6a582dc7db8ea388229de1dd245d91bfa93c71e3e7b9c17f84264ab525	-
assets/lang/fr.json	1-922	JSON	a5f65963376445a4c75ba2e0e3cb83983abb0208fe24ea8a000a161c106cde46	-
assets/lang/he.json	1-797	JSON	7ce1724f7e4a05a59d11d665d3db14929b40e0ecf1b877258326bec8477a5135	-
assets/lang/hi.json	1-797	JSON	92c196dc651af796352905b721647b965ee5c2f19f7e75b5772272925da767b5	-
assets/lang/hu.json	1-797	JSON	97a9111c1c9c634493ec0c7499188b995dc9672c0f87fafc35d51e2be21c84f5	-
assets/lang/id.json	1-797	JSON	271f661df2c9e9cfc26af0ef5d711db872b0f97687a80d177efd01b212f86b47	-
assets/lang/it.json	1-797	JSON	43f420ff8b5d30143149dbf5a1a1d6c692f328e9ad594ee767ebfa174c71f46b	-
assets/lang/ja.json	1-797	JSON	7c8f98f89e304dc2fe937f18f16abd323baa5df9600f05957f4561af06f6b674	-
assets/lang/ko.json	1-797	JSON	26ce3f65ceab4556b50b8348ea84d936d0ca9acacbb47266ec643796af395ebd	-
assets/lang/lang.template.json	1-1085	JSON	473f5b1c6edda7b0a7fbc92b9385bc45f98baed0f1f2cd073def8b8b3aed2f0e	-
assets/lang/mr.json	1-797	JSON	58b8464fd3faa8858dc5b25d9f04c197bf4573354a174ca4d1dba8b3f171070f	-
assets/lang/ms.json	1-797	JSON	7eab3e022e33e503c53078ce5d1e9eee30d297c62fa212002a1e2b693d732a28	-
assets/lang/nl.json	1-797	JSON	a6ac986fc97993410bca21c17bd571eab35911f627c089e27a391980a06fb873	-
assets/lang/no.json	1-797	JSON	ec0213705f86633bfb5a6ed0ff9cf579f60543ff43d471517489e7a0522d2663	-
assets/lang/pa.json	1-797	JSON	0689e171792e0c5a4c55e74fa3e1273516909e670ff4ed5a63cd98489620db6c	-
assets/lang/pl.json	1-797	JSON	f2f7981d44950116d466284377e471ca325c01eb3aca4ee6565809ea31e27340	-
assets/lang/pt.json	1-797	JSON	3125314336059f36ee143f5016abff6f629ba0734fd17b73312b9f68f59bbcb5	-
assets/lang/ro.json	1-797	JSON	67dd41f9f157b21df3def8cdbb0f0a2ab952850579f193e25592357526e03c97	-
assets/lang/ru.json	1-797	JSON	01bb0516fbcefaafe4433a359d9337e4a5419b5bd62199d69f0db62f83af159f	-
assets/lang/sv.json	1-797	JSON	0f58da3d60cc42eb594391ffbabd823b0d6c8398f34e6aeb76517e251ee4655a	-
assets/lang/te.json	1-797	JSON	51479940c84f54181afb0303483253c4b4002b6ef5efbe4b34bb13cb92137791	-
assets/lang/th.json	1-797	JSON	fe11df0db669df059cd92ac8437fbacb3ffd37c87e87589bcdc4289aa967b5be	-
assets/lang/tl.json	1-797	JSON	9539066e0fc86ca188fe39850a93c6f3aff00526dad29e637ba70653fcaaa115	-
assets/lang/tr.json	1-797	JSON	26bc6392747cf73b8d099672229104b9abb46dfe4343c983bf0c4bb17853791c	-
assets/lang/uk.json	1-797	JSON	446e317036516538574bcd1a41ee54634ec516e47472da7bb88be5b822e18f38	-
assets/lang/vi.json	1-797	JSON	9377d0a5256d078e825b28f7f3d1f168db074301c04b50fa316fdafb46831c38	-
assets/lang/zh-Hans.json	1-797	JSON	d0edd2c3d01e7e755311ec7d067a0446a9109130cab08775bec280ba8f92b201	-
assets/lang/zh-Hant.json	1-797	JSON	317add2a0531ae1f31eb66cf8760af06fced94e40e83042222c58eddcd6df1a5	-
assets/legal/imprint.html	1-19	HTML-Parser	2c0f5f1585ab572541025bbaebdb6ca708ea8a8bf1f7298f56825e6eed73f78c	-
assets/legal/privacy.html	1-27	HTML-Parser	d879e41d283eafcb3c4fb84c283c5e8b7287e213d7a1e5cb4d23c17591201900	-
assets/legal/terms.html	1-64	HTML-Parser	4f56167639d45d6283caaddea62cb0ed6d43061cd4db41d85322ecf0acab4d8e	-
assets/personas/fitness_coaching.txt	1-61	Textkontrolle	8852226c0a9222781ea4e3b40e9ea5154c4eec63eec8f0016ea3be2187d69c99	-
assets/personas/psych_base.txt	1-44	Textkontrolle	d4c6e73759843c92f9887dc064f64c9197a6de5e4c52927a0763a010efc2fb60	-
assets/personas/sex_flirt_erotik.txt	1-59	Textkontrolle	6fb15cfd59a19d8202d91c4cac0162b6e8eb2ece20689aad87ecb567e0cf7d30	-
assets/scraped/data/sunriza_content.json	1-75	JSON	fd48674b4387796d345a8e5d5b6862f84b4231756f80515f8c1308e19291f623	-
backend/.dockerignore	1-52	Textkontrolle	35c4f1734eea04fc23582d98fd34d0c85b45e67676fe3d63a39bfd2b2d41668a	-
backend/.gcloudignore	1-34	Textkontrolle	df89c1f99edc21092adb3c37cc783d04d9fcb906d583493180acc0e6fe9a3401	-
backend/Dockerfile	1-11	Textkontrolle	653904b09a863866aee7670c6d55b04c2d89fb1e2f5cc897beaf873ef3cde593	-
backend/app/avatar_profile.py	1-32	Python-AST	859fbbd9c4088b443d647a842e95caac9427a835fe9d85b2b5dab2acabae4e56	-
backend/app/avatar_publication.py	1-24	Python-AST	629de67fa62aa9544ff1d1955e8d0715bcee85335dba21a02a46681f0cc5516e	-
backend/app/chat_turn.py	1-182	Python-AST	18fdc1b17cf476f0734959dbf9a791a1d5f632ac6ed50c16b68d94251617639d	-
backend/app/chunking.py	1-84	Python-AST	076cc8c8572461909a0546c06b8dff1a724f71a7ecfde7b5798d998f27559637	-
backend/app/main.py	1-2893	Python-AST	3bc57a38354c55fec7b1b34a0a6a7e0620906b2ae818b649213ba8f851ced970	-
backend/app/memory_sources.py	1-167	Python-AST	cddd020ee0a8c1f87dabf8513be612d1549ab2d4356ed8c3184e6650f4315018	-
backend/app/pinecone_client.py	1-200	Python-AST	0bef2518bf084809101c87aa1d49cfcf1980edf08ca7f9e1327e251a687445ca	-
backend/app/training_proxy.py	1-118	Python-AST	e5c48fbb02fde609c3266c729ef1ced977466fe1646e286d178d0b7a97064810	-
backend/app/voice_room.py	1-58	Python-AST	63bd51ffda7aafded55e917be94957af381f23aa22c3b70269992b2e9411d6b9	-
backend/avatar_backend.py	1-301	Python-AST	4235f42e5f0715c2fdf2e3cf4242073c0494dd01085dcc6f6b2c95dc24463b95	-
backend/bithuman_agent_complete.py	1-353	Python-AST	0e838639f7eb2cc2a0d9f5b4dc92ce0f5a8131662743e2c097b5ed314b138b31	-
backend/bithuman_agent_elevenlabs.py	1-197	Python-AST	11f30f42ecd57a7ee827fda8e54da1e00517e3aa86fbc41f0fd811270a382daf	-
backend/bithuman_livekit_agent.py	1-132	Python-AST	e9a65bd577c6d1b291a5de28ff4f049a5f952684980ecd0852b57d79a8daf574	-
backend/bithuman_service.py	1-735	Python-AST	deaf7851a2b139541679514e26a8ac178d059ac16f3d03489ce445ee0fc19321	-
backend/bithuman_service_clean.py	1-538	Python-AST	6ea8a6dee298f0d9e3a5080f03bcf489b13c5bb0e2a71c1880d7ddf305eb0961	-
backend/check_bithuman.py	1-11	Python-AST	21043ba57db11318802e5797545024c716ce6952e378be7357259fdc202ea7e3	-
backend/generate_dynamics_endpoint.py	1-234	Python-AST	caf332942d83d77e47ff23202ef9bd94fbc30603155b09d2ec722ba0bf4c6ed9	-
backend/liveportrait_stream_server.py	1-138	Python-AST	fc699c01358886b81976f107dac589f74a84b740f425a4cb65b99bf59c2a11dc	-
backend/main.py	1-87	Python-AST	350a72162a658db03c0eb6d09059230e19cf0ffdf997060bb3b2084b0a5996ae	-
backend/requirements.txt	1-43	Textkontrolle	9e79617a6bf7c83f8aa5eb517ddfe7b277c6f47eb4830e368c8efe2fa0ed22d0	-
backend/requirements_agent.txt	1-27	Textkontrolle	953724460f4b196facfd16ef9cca2c30bcc531c21e138bfe3ee6ce4594f8ad0f	-
backend/start_avatar_backend.sh	1-26	Shell-Syntax	14cbb70de35fcdceb73cfd94211f40a55cc7f7e69bc2e1e8e967f9ba82e12ca0	-
backend/start_main_backend.sh	1-38	Shell-Syntax	8e543ffc3f711a2e082b937c1dc2312318f9f5ce82ed839a62c59efe68145b1f	-
bithuman_agent_local.py	1-97	Python-AST	f412901e37ba7b1ca21506e68b92537af0e6bfc9de14d9c6df990871f8f156e1	-
brain/webHtaccress/.htaccess	1-22	Textkontrolle	d6e69bb2b8c097e00068cf6376fe5aa0fd27014b8bcc041633e0f0559268f98c	-
check_all_modal_secrets.sh	1-42	Shell-Syntax	68ee2c1e3e07a706ecec9813dedaa84cc9c5eb8bbf28091efbc0f061ae962528	-
cors.json	1-7	JSON	4f957775b0b4086aeb1a977ca749a57f98e7e6ea781a5998d9b3271340a10f67	-
create_figure_paid.py	1-133	Python-AST	30ed72c43461e1a982c402187986d49717b7d2ceb7b8a4044d8633ebb0dd7753	-
create_imx_model.py	1-119	Python-AST	52552387341fabac62ff76d77ca2ab771c2646d9acae77762d41aeddc3834ea9	-
database.rules.json	1-77	JSON mit Kommentaren	48825999d766c0eef77fcc549974f56ac7f81dd2fd650f77747615e36d1b2099	-
deploy_all_modal.sh	1-45	Shell-Syntax	209372f956624de85f8b90450a8354f3000dcb2eae145577e85c7b7ca5a9056b	-
devtools_options.yaml	1-3	Textkontrolle	e8ba6877169885107d577db47d3e9eb10b32b7aded5959dfc52cae8022a5de84	-
docker-compose.yml	1-86	Textkontrolle	1cec52312ffaac0e2daa489d695621e74a4cf6d666d61447b133bf78c2e15618	-
firebase.fanclub-test.json	1-14	JSON	fa1093cf3e51c88bd1ad32ab72d16a3360fb43309e31c0f3c074673e1b4e47ff	-
firebase.json	1-1	JSON	a807652d5e5dccdefc8e1f4f0722053c700aada87038860217097bac65480edf	-
firebase.rules-test.json	1-13	JSON	6196dafb2df6a6238e1b7d6a0beeaf4bd2341456eb637c636b67b0b08b059df2	-
firestore.indexes.json	1-128	JSON	375fb763c8b746f2f8130c262ad0f13aac30908b657093136597065bb5f8188c	-
firestore.rules	1-789	Regelprüfung	d26c2aa35f2811fd26d2eaaa11e067f7aa2c0cb58a9d4139ac7248e9ec368a0f	-
flutter.dockerfile	1-55	Textkontrolle	5dcac7cec2de9898d90e0a899024cc4c5c7124996d7948d8ff9fd3e70002ff8c	-
flutter.dockerfile.dockerignore	1-30	Textkontrolle	7fc4a547023311b807a1722dc95b8cfc11695f8998036b019ed7eff0f532f230	-
functions/.gcloudignore	1-16	Textkontrolle	9c20b803e45cd91612bcc0113d5e925422cd5c90686feaa4487e0349ae0951b2	-
functions/lib/accountErasure.js	1-542	JS-Syntax	d916439e0ba1a8bd10a52b212de9d14bb2464d91b8b27457a02528b6780c36b2	-
functions/lib/adConnectionVerification.js	1-132	JS-Syntax	4886c3d0eb6c2a493ddeece36b5c1f5590ac7c5ad0ebce584a2a7988a8f9bf66	-
functions/lib/adConnections.js	1-173	JS-Syntax	049b2146e0f7fa3022ca0dedc572eebce18f09a3740acf299d3015b1154d7799	-
functions/lib/adPlatforms.js	1-223	JS-Syntax	afd9850cec8330b0725ef71a18360a19ddcdba1b408491877290a1b3904e0d19	-
functions/lib/adProvisionTypes.js	1-20	JS-Syntax	eb744d156efa6b1cabd36f6cd027b76b1318d2d43608fde4382d80f03debf3ae	-
functions/lib/audioWaveform.js	1-137	JS-Syntax	f9d7d7342410124fd24d149733989812e0d2099b1928bd1194ca9b9f391ac936	-
functions/lib/avatarAccess.js	1-565	JS-Syntax	a39e1908d5aa5c3dee0f5365d8a0f14e5192c280cf227ca3fdf3167f7047a315	-
functions/lib/avatarBundleEditor.js	1-240	JS-Syntax	324d13beec9fc875499076046e838aa0b4e3f405c5c6221c3a12139b85201f3e	-
functions/lib/avatarBundleLimits.js	1-6	JS-Syntax	f5cd75df1a2c36a5e725d449a5dfe255fa402d9dd630648ac51cec04cfaeb046	-
functions/lib/avatarBundleOffers.js	1-136	JS-Syntax	0bf8165b8ccc0ff34eb6417a6c13d62e2e28f4913262fd5f7d1864cd88cb60d4	-
functions/lib/avatarChat.js	1-273	JS-Syntax	6dcdf8eb10a943a11d69cea55f0c154af29426e6719c8a6f89177ba83b802f33	-
functions/lib/avatarCommunity.js	1-172	JS-Syntax	3ccb7e839918685eed398f4a5a9868f4cb10a195519015ad10b925301970142e	-
functions/lib/avatarDeletion.js	1-441	JS-Syntax	7befb544f559ccce75e653d79c2359885953ad9545b2aa058950345a1aef9995	-
functions/lib/avatarFavoriteMembers.js	1-82	JS-Syntax	869e28ac184f1c6892b07c7e7c009fe65d1b7d961805a4ce8e7d95063bc8eae3	-
functions/lib/avatarHttpAccess.js	1-103	JS-Syntax	8b919d0d356d0f689fcafc425d93adf2311d2827eeff7773c592add7aad5a968	-
functions/lib/avatarMediaRevocation.js	1-304	JS-Syntax	8bf9026713d1b84f96043d0925b1421100370bef033db3a885200d81694fe0c6	-
functions/lib/avatarMemoryFiles.js	1-549	JS-Syntax	879788e974047a86b7767a4122c76b302294bdfdd2352c38e06ee27581faac75	-
functions/lib/avatarModeration.js	1-268	JS-Syntax	6b16d93d42b335f06651947475d1a13e2224b0f6a3ccbbf92a5c96a3ac7f9c73	-
functions/lib/avatarProfileFacts.js	1-33	JS-Syntax	0f0b324a5776edb929eb54e44608914d30f65d64ef9adbc5b1c3c5463870ea31	-
functions/lib/avatarProfileIndex.js	1-46	JS-Syntax	3bf7747ebb8036d9025388a67b95d3e5b24f947561142fdee9c01752f5c643ea	-
functions/lib/avatarPublication.js	1-34	JS-Syntax	a1ccf0075fcf4113dc1781e120efaac0940291f6c43725f00d3e59a32c2818fe	-
functions/lib/avatarTraining.js	1-905	JS-Syntax	edb193e62a96c94d9e031cf12e17cedb2536ce73d4833907d9f34b9c0d7c037b	-
functions/lib/campaignAdBooking.js	1-612	JS-Syntax	dc8d9cda205c5b875d95bc6d28199af2459c887574712018d87b90e54d029834	-
functions/lib/campaignAdMedia.js	1-165	JS-Syntax	0d217fb8c90159f197d9bce78b4000ad59f852a38e39c741e9227f8a1f58fbc8	-
functions/lib/campaignApplications.js	1-145	JS-Syntax	abb81766133d13cc208147d549a1fa011c92d183b7663a90adfa7d3f8e0b4474	-
functions/lib/campaignArtistIndex.js	1-340	JS-Syntax	2060cd2e0a928087cb645787c40ada419702b7287a86b5100dae2bf6f61bade3	-
functions/lib/campaignCart.js	1-1273	JS-Syntax	a0e40686a81173013bbf9afee678b087d0a9d53b35108ba5b6f5888562698d39	-
functions/lib/campaignCartAmounts.js	1-27	JS-Syntax	3454036d1774acf78e417aac1e47d541039736126a543892cd3a05f661983e28	-
functions/lib/campaignCartMediaTax.js	1-56	JS-Syntax	b3e0d8515915ae7cdd6d0de6a6772d1e45aece58b8e0cd6771fe6d772d8e4458	-
functions/lib/campaignCatalog.js	1-121	JS-Syntax	10cc96c288bdae92d25fab5d2d22d7393d0fabd9341080882edb2bcd692bc554	-
functions/lib/campaignDelivery.js	1-368	JS-Syntax	62abb3aeca9db72cca7d3c3f6f7015419603049f2e18d3f0975e89ffdcfbdd74	-
functions/lib/campaignDiscovery.js	1-241	JS-Syntax	23281c21c3baf6a741ebccb643b5486b8188a86fdf23ef3fd1de549ecc55f8dd	-
functions/lib/campaignDownloads.js	1-211	JS-Syntax	1283a3d3dde54dd21d2c530a3060254d5384fe96b99d437f2b903c1e9c0f587d	-
functions/lib/campaignInvitationChanges.js	1-62	JS-Syntax	da21cb8956546a137382819b6f79f1067260275f3ae00eccf6cb51ed91b01a96	-
functions/lib/campaignInvoices.js	1-127	JS-Syntax	0be19cd7e5a53075b02f4f19f2142fc3bf485d357a5db9df4a7654a44fd1c011	-
functions/lib/campaignOffers.js	1-423	JS-Syntax	8b1425f71d9fdc5e352c0e6d2bcca8cda49a2ac64469159bc52dbe31e23217cf	-
functions/lib/campaignPayments.js	1-582	JS-Syntax	228cff5542abe24e7dcb3d5f6557b315d2c8ad5c236cfac4fabaae62ec0b43c8	-
functions/lib/campaignPrices.js	1-113	JS-Syntax	1a28dee0aff8ad2cf59fcf13c508a36982410f52d475d049967d1c137e9e4971	-
functions/lib/campaignSeats.js	1-255	JS-Syntax	62a187aa5604fea45132758a757b157187f6e71489ce78ca687bf5dbf006a2dd	-
functions/lib/campaignTestCheckout.js	1-68	JS-Syntax	5672c353ade33ad9e5d027fa3b7b19cd7b2d9a00dd3811e703ed0280d539e06e	-
functions/lib/campaignTranslation.js	1-129	JS-Syntax	19df58bda2d4a7ea1bc09ed901927ca6967dc2dcea98240b4380031765d6637c	-
functions/lib/cardSetup.js	1-22	JS-Syntax	1351bce360464b752f5f8379204c1c2ba3ac2b948c6dc5004d82fc428cd18314	-
functions/lib/centWallet.js	1-52	JS-Syntax	383bd62db126c06de5310a8b707d797724b3dacb61ca594102663c2bb50a22be	-
functions/lib/chatAdProvider.js	1-77	JS-Syntax	717008016bbc3d0a0ba756c9081fff373d7f4b024087dfb3706ce5be9deca30b	-
functions/lib/chatAds.js	1-169	JS-Syntax	ad2feaf62d8f9a97acef63d02dacf004f03612f18ad17f8c2356cf8e765dc73e	-
functions/lib/chatCapabilities.js	1-6	JS-Syntax	a466eb74f547c0a43bf6095af2b7a99fce8adf299fe8e3dfc6f669b27a0f0070	-
functions/lib/chatTurn.js	1-136	JS-Syntax	2b2c5e19a7e1fdddd86277f9d4614f07df949b63e3e04691d2ad8054a822b907	-
functions/lib/circles.js	1-545	JS-Syntax	40175299df14188cfb8700d9eea701c24931bbea728a2706090ecb832c82bd0c	-
functions/lib/commentNames.js	1-84	JS-Syntax	1c860b8f7331b12ffc924f9fc6e835e9d827156946717ef76a407f7c906ce2d9	-
functions/lib/config.js	1-43	JS-Syntax	fd2572e369a1546ba90fda4d31c5bbc51b30f93d176893494f3512e5aa832c51	-
functions/lib/creatorAdvertising.js	1-112	JS-Syntax	663b47c9f51285a3ba86767725887bdf6c0378d47d10e37a130d86bd9392e4c4	-
functions/lib/creatorLandingPages.js	1-270	JS-Syntax	47368a7daa781bcb60c2a9f6715643172ef36eae86b004c72b1eb5ad3db09b10	-
functions/lib/creditGifts.js	1-120	JS-Syntax	9c13514ff7bae3a95a5e3ee504f34806ff451c30e3a995aeb8662b917ae64342	-
functions/lib/creditPayout.js	1-178	JS-Syntax	61ec7b4b72fb6656fbcc29a202792e6c1a3f03a1bb59fa5fab7cfdf3be7bb161	-
functions/lib/creditSubscriptions.js	1-245	JS-Syntax	9b8f8ea9ed83026b7ab8c65aa39f1d3fa9e33a6998ad4b14b156169ee2dbea69	-
functions/lib/directChargeAccount.js	1-51	JS-Syntax	d7ee7e05e155a0cc73423b3ff76e01fd87de864484a86133840ff231b0d9d0b9	-
functions/lib/factReview.js	1-192	JS-Syntax	1384cb17e38f822dcca196f00b3c6a9c1ab71755006788ec23fa889e483c95e3	-
functions/lib/fanVideos.js	1-307	JS-Syntax	3f8f076dacc91c4eebd468781738ddae48c6a3beb5f2a96af2bd0f72ebb351a7	-
functions/lib/ghostAvatarShare.js	1-112	JS-Syntax	c8a16625b707c69c91a42a01bb1fd846b549e06533dee09f1bce09f1c6b09bee	-
functions/lib/ghostCash.js	1-325	JS-Syntax	9872ad8d89e77228aac2c6569d52a3c30bdc2edaf270a966b70370581966e3bd	-
functions/lib/ghostLabels.js	1-424	JS-Syntax	7de82721ae63ffbcc6ca4d281d458704f1faa88717b239eae6e426c0c66ddf37	-
functions/lib/ghostMedia.js	1-141	JS-Syntax	3096d192e7ec165663d8c2040c3ca5af522e4eb83744e387c165d1c224dd024a	-
functions/lib/ghostWallet.js	1-166	JS-Syntax	0d3a4c0e7348e951d776504e2136f3c2867a4fa7d99d348a75f99b372d211bdf	-
functions/lib/gravityChatAd.js	1-127	JS-Syntax	612788b20dd097d89a80ec13c761838e36a03b1d119a32ac69bddc5d0f830f8a	-
functions/lib/heroPoster.js	1-98	JS-Syntax	65b1fcbb72e92605cd1e56621d010c44dc0d06476152a74a8c341a8f935dae5a	-
functions/lib/heroUpload.js	1-274	JS-Syntax	c790f69be11f42d32ecd2898dfa2ad7ff9bb3007e5a7bca142e5f668551c006d	-
functions/lib/imageThumbnail.js	1-103	JS-Syntax	3ece342e3b4a38507f7540d53df184d74203cf15d4cc319bc81101ed5392ef97	-
functions/lib/index.js	1-1478	JS-Syntax	ce22e6038a81bc52fd44e923e8b4123b6583d2e84409b51535d9533b670c994f	-
functions/lib/instagram_thumb.js	1-89	JS-Syntax	c31bcf0689bd0959c117fc44a8c536c4771428e57fba43b4d1364a5784243b27	-
functions/lib/invoiceBasis.js	1-71	JS-Syntax	54e820b1e27d625d44dcd1c2637014842fcea289ecd6a2baab82cc6fe564c339	-
functions/lib/invoiceGenerator.js	1-336	JS-Syntax	8a65352f69a62bedf2c820a1a8262afb24213f325338f2036538cc59eeccb271	-
functions/lib/legalDeclarations.js	1-143	JS-Syntax	c7d7be913776080b81c88424e6fd9bd3d327367c1853d9cd912893013a079fcc	-
functions/lib/libraryDelivery.js	1-234	JS-Syntax	c8e5b43583b380734bc45e8903a5492e20d61704aff1bcdd00bda4f495544eaf	-
functions/lib/linkedin_thumb.js	1-75	JS-Syntax	cc637d3670a7f30d60067355353039a72155c01526a3e2a4d59ef6bf339c4622	-
functions/lib/liveAvatarGeneration.js	1-325	JS-Syntax	f41e4cbdfefe924a80fc3770a9dfd3f6b96ea55e2a80eb30dbbb5239ed10b866	-
functions/lib/liveSpeech.js	1-175	JS-Syntax	ed83d50e7ecfc1ac484fbd29a3ecb09dc1eda311f6db1ff34e2f2195e4d2fa76	-
functions/lib/marketWallet.js	1-192	JS-Syntax	c70db6c7975bcfe1720465adf3060f9aadb9207e1ef11b0b19fdb73a65629f0f	-
functions/lib/mediaBasketAmounts.js	1-58	JS-Syntax	ae2fb473c7ed3354da3ed66094bd3df7082e18dacb5efc8e30943978cb76c44c	-
functions/lib/mediaCardAuthentication.js	1-85	JS-Syntax	8f8a74037ef136bd5d58f9158b69f69071380cd54e6e446c312876102375ac81	-
functions/lib/mediaCartQuote.js	1-41	JS-Syntax	0f2cb59a27002cf5fc74685d4aa48a9d07c04e17be2425d4d37f666cf72d2199	-
functions/lib/mediaCheckout.js	1-665	JS-Syntax	5951299414b8af639cb62153e19cc1e6032be859d20a5d2df28e232e62b96d74	-
functions/lib/mediaCheckoutBasket.js	1-316	JS-Syntax	fe344e76ad233ff0ebc46c3c25fefc945b7d01c85bddf9a0d46ddf716700949e	-
functions/lib/mediaCheckoutReservation.js	1-346	JS-Syntax	37fac2319a0df483da48b7f8bfe73ad68fc47148968798a786ae9014dd93a18d	-
functions/lib/mediaCheckoutScope.js	1-32	JS-Syntax	2ccbf3838bf127400d0ba83671cd9fc0474f96e6c280f611df3a1cff1c96e1e8	-
functions/lib/mediaCheckout_old.js	1-10	JS-Syntax	37b6542efeb13d81042e3c02f8e2674e1611cfdbcf7dd8c097ec41e3b1929042	-
functions/lib/mediaConnectSettlement.js	1-308	JS-Syntax	51f5fa9556f02be22fa17187790814f30c09083cfac5c8a44d60ddb2f2c18abe	-
functions/lib/mediaCreditStaging.js	1-80	JS-Syntax	8868303d409956bf666d25af261b63dafbf9792de69a9fc4171e060ba928b208	-
functions/lib/mediaDeletion.js	1-1115	JS-Syntax	7b321a493e7108252e731733715ccd6adeb85232b68065d817af54842eb066fd	-
functions/lib/mediaDirectAdjustments.js	1-261	JS-Syntax	41a31ce3486928ae1d7b648842431eef84d268963ce472166cb0942a1dcbab6d	-
functions/lib/mediaDirectFees.js	1-275	JS-Syntax	3d5ff4c24833eae16e5d0e5e99ffdf4da4f8ae77ae137b91b21c290d14b16b62	-
functions/lib/mediaDuplicatePayment.js	1-179	JS-Syntax	51c1c990f61c80732c8b64bd6ed794d0b64c4d2ed3f3b845fbc852b7f656b126	-
functions/lib/mediaFileRelease.js	1-148	JS-Syntax	40fad96e180fdd9e847d53a0176238ced0dd76674703a4596caa5d4c8bf5da1b	-
functions/lib/mediaMaintenance.js	1-376	JS-Syntax	d30dffb6465b851eafb4fd6acf6440df0da045e281d5b028b2b292f0085b46b6	-
functions/lib/mediaMoment.js	1-372	JS-Syntax	6a9748d077c46c210ed8e800c6b3b9e2c603545ba2c17edfe61f28d919db1386	-
functions/lib/mediaMusicLicense.js	1-451	JS-Syntax	15c38242ab6c44093fae5adc60eafe0dcab5a8c24cb7854b162e0bc2ab9589b6	-
functions/lib/mediaMusicRights.js	1-140	JS-Syntax	40a93ea4e24db50925d78523255a9117c469acf51b0d8aa08960b2bfa075138c	-
functions/lib/mediaOfferPreview.js	1-454	JS-Syntax	d8d2f4ae988529ca2169f0885b467decf565392fd6031b79643eb80df54074bf	-
functions/lib/mediaPlatformCartAdjustments.js	1-180	JS-Syntax	c14f649f0988bc14d826ba13a9b67d6111dd7fb54c7523430f6527621fae9724	-
functions/lib/mediaPlatformCartAmounts.js	1-94	JS-Syntax	5e03c2be81d244f46171800a81e0fcd59856c9d0813af0fe6a2cd61c6245df9b	-
functions/lib/mediaPricing.js	1-309	JS-Syntax	4c9ff3e0d19f01ead71af02d46a7945beb9952b24616094c1264e05b49ea60c7	-
functions/lib/mediaPurchase.js	1-378	JS-Syntax	35002a97c6b287dc8bad09cbaf7b47fca6ddf48feeddd52500b1ec557867698b	-
functions/lib/mediaReferenceRates.js	1-130	JS-Syntax	ac6734d799457258888e6e1b8730b5e76679e1d90fd710b6095ea67fb31d514f	-
functions/lib/mediaSellerTax.js	1-203	JS-Syntax	5cb3fa43e6163b16063ce7912767ff19d53a921a0c8242b2216eaf2daf55c45d	-
functions/lib/mediaSettlementAdjustments.js	1-329	JS-Syntax	b0d71a8c7d485c3c17f4d3a96aaa7cfd1cc199c7d4c583696516cae5f617d484	-
functions/lib/mediaTimeline.js	1-490	JS-Syntax	e4693015900d482eb4cc2ec2f873e1c432c1f5a006bd5e0d97310694f71c2615	-
functions/lib/memoryApi.js	1-169	JS-Syntax	e6eae35e11afb23d3691f354a8e798fe93a9046d73e43ab9c0137b8efa237571	-
functions/lib/memorySourceVisibility.js	1-113	JS-Syntax	20e73388819ee08e222f0b6c596d0e6b0c6a34c091e03fdc24545e55757f676f	-
functions/lib/metaCampaignProvision.js	1-178	JS-Syntax	63b53d26fcea8008ddf45e7744706021d5d08629b3ef2f0b24b18b95a09d2b9d	-
functions/lib/momentAvatarLabels.js	1-71	JS-Syntax	2a7346425de1cf24a42d98ac68701e542eb6cba628a2fac4a45bd15eba651403	-
functions/lib/musicRightsDeclaration.js	1-98	JS-Syntax	d891456935b5ceca00e2886443651c48c18427abd4e97accdf139a2627d607dd	-
functions/lib/negotiatedSellerFeeHashes.json	1-38	JSON	dfba39570fe40fb32817fcb3a2e8799221db5055cdd9d272997df4b6cb1fa934	-
functions/lib/negotiatedTariffs.js	1-150	JS-Syntax	5f967fa213634a9cb7b25c3b92f87423a4b84bb3157f9baeea0e49faecfd9a33	-
functions/lib/ownerAvatarListIndex.js	1-148	JS-Syntax	99c3bb2dff4948d68505e0810975860d8518df387ecc7ec50562f2bb5f3496ba	-
functions/lib/ownerStorage.js	1-343	JS-Syntax	0708e22774b0084125842232896f2959df84817e4f85d0d76252d4549a42521a	-
functions/lib/paymentMethods.js	1-200	JS-Syntax	867be22c0a20ec4ae3dcdfb99d802943f0c8b01af0a7ee4c8c6917bb78afa123	-
functions/lib/pinecone_service.js	1-449	JS-Syntax	0b6cceef8e96ea87de762cfe51194ee9306c6b78a2dc74038bcd230dfd6ded6e	-
functions/lib/premiumGift.js	1-54	JS-Syntax	68b895e4cbd399e3f108534a6c4da9ff9fd6bcfae983828072780170a4779e78	-
functions/lib/preparedAnswerIndex.js	1-87	JS-Syntax	01ef5392557f2d199b745ebfcd11ce5ba8240dbfcf5bedf4d2e3a5b522fd681c	-
functions/lib/preparedContent.js	1-321	JS-Syntax	85aaff4d10843487f34914f8811b402a909f687157461dda92c5d47c8465a390	-
functions/lib/promotions.js	1-511	JS-Syntax	4c69b003bd6a9d38fe1dfb64cc1487b454fa04077646723bcfb1b02e2330de9e	-
functions/lib/providerMedia.js	1-135	JS-Syntax	8597a58930c7287c05f58ebcc27f4abe6cb0c45628cae26020776091ea37c135	-
functions/lib/publicAvatarDirectory.js	1-509	JS-Syntax	26da1cd4e9076f88876d0b6a8b6b4b00496d5574b91cf9a44dafa5ce36d07c07	-
functions/lib/purchaseConfirmation.js	1-288	JS-Syntax	6932edf28ea32908564a21e6f395b1c11da082449d3d7e40ee46a750519c2395	-
functions/lib/rag_service.js	1-218	JS-Syntax	c53b279655366d008f3274fe42d73db64e88510397c2302a6872b75404bdda68	-
functions/lib/runtime.js	1-27	JS-Syntax	1e4c7a7d26c44b855ff7a596f37e9d7e0c3cc91b7f543a675752cecc45cd0d27	-
functions/lib/savedCardIntent.js	1-94	JS-Syntax	374768f969b650f0b59f5538e21f29bcd43a0bde74bfa7a0531f3fe7d03b226c	-
functions/lib/searchGrams.js	1-20	JS-Syntax	d365e3837af778256080c709290c91ce587288566696ccb7a1938f8f35067f38	-
functions/lib/sellerDisclosure.js	1-139	JS-Syntax	ffdfc0556aa8d0ab9da7638ca1760bd06c6dda7cc269ef0397074003e04127a4	-
functions/lib/sellerFeeTextHashes.json	1-38	JSON	9a3893831e65d4364925a52051eaec9bde026a3b1873bea7016e5acf2b23b82e	-
functions/lib/sellerFees.js	1-36	JS-Syntax	1bc839ddb107c138006aef6756769e71fe95f905648ff5dcce7e34a4a91eb822	-
functions/lib/sellerOnboarding.js	1-235	JS-Syntax	29f8b55362cee32de339c0e9b4a8862d2903fbd7f4f3de45caf532a290f36cc8	-
functions/lib/sellerWithdrawal.js	1-215	JS-Syntax	35e00b92efc88bffd6c4615da5b400de0ea86dbe883876389dd3c71f0d4b22f4	-
functions/lib/serviceCredits.js	1-196	JS-Syntax	8fea672f6a8a1ab8fb442218c63b9aaf541a590104633b5dc77a43277908ee3e	-
functions/lib/shopCheckoutRecovery.js	1-25	JS-Syntax	89e9503e13c24a21a9ab153f6becea01c0c613106fef0938bcf22358b5966bd5	-
functions/lib/storageSubscription.js	1-315	JS-Syntax	debf925b3552aa5544bb9edd532f1663c63745f6074f6a6ee9e6da3bc66e9ccf	-
functions/lib/storedVideoPreview.js	1-76	JS-Syntax	e8f93f78343df18ea4a4a80c64e2ee490ba9ff90868fa06fb0de2c3116313942	-
functions/lib/stripeAccountOwner.js	1-152	JS-Syntax	0034162b4998332ecad1118e04f79045143d0169820b06c71eab6e7e8bbc96fe	-
functions/lib/stripeCheckout.js	1-502	JS-Syntax	67c76bb1077aa5781342d6d1c278d2e35820d904edba1a32081c2b7f558c19e2	-
functions/lib/stripeConnect.js	1-414	JS-Syntax	b7988f53d58c60d6f95018ce2b6ff9b8efdeba04279c4423676524096e310341	-
functions/lib/stripeEnvironment.js	1-146	JS-Syntax	5f691bae61bf1eaaa08aa04d6190c6359ead74e1341fec09d1bf04a041f9c757	-
functions/lib/textToSpeech.js	1-102	JS-Syntax	99a62ddb35c94417e16b53298b4c76ebbb53e31c538c9d102f2e282270fc174a	-
functions/lib/tiktokCampaignProvision.js	1-249	JS-Syntax	c55dee30fd1fec6108009fa0a494a4f08bb561cade693de18b81cc78b2c81b36	-
functions/lib/tiktok_prefetch.js	1-185	JS-Syntax	769286cb59c82a73c6cc7998d1ffaf2d3228856d257597fce8f3dbdb34ede476	-
functions/lib/timelineAds.js	1-755	JS-Syntax	ecea5c5e05b18c3b461fce691105596463d1fd7892574a17572105b233bfed3b	-
functions/lib/trackDuration.js	1-85	JS-Syntax	6129488737d513cc248adf2b12c6f397a898e3799b31a41e92ef1e7d33e69de1	-
functions/lib/trimVideo.js	1-190	JS-Syntax	9b4c83e2b0d2ff9bfb0380fabaf1a7e220a743d007f8a48982e640aa7fc77773	-
functions/lib/verifiedStillImage.js	1-172	JS-Syntax	8f3187cecb8665a7c5664c3e809f22430ed35c5846bdf4a860f8ea0ed33869a1	-
functions/lib/vertexAI.js	1-187	JS-Syntax	0817d89a0fc8ef4b0861da5df25795fabff33433f9ea15960f1634c623cd0670	-
functions/lib/videoPoster.js	1-239	JS-Syntax	f12faec18e4573dd631830a9c8fef01371c4cc1726181e2d6a5ee464c4d1781c	-
functions/lib/videoPreviewJobs.js	1-176	JS-Syntax	36d4b52524d642a41b90e574fadbcaa964c0dc60cb2cb81781c13d3a485b6693	-
functions/lib/weeklyMediaMaintenance.js	1-140	JS-Syntax	85b1c2b8596d377fc5272bb50374ae2d7de31f0f0679df753344c85d6c5686e1	-
functions/lib/x_thumb.js	1-218	JS-Syntax	7cbeb0e0ecc1f3b9c07643bc1bee318b553d591fd5840a201f0567e4345347b6	-
functions/package-lock.json	1-4100	JSON	1872d508fff5ee8c42bb7f442d2051a4ed6266787b8fa7677fedfec83dfbab81	-
functions/package.json	1-50	JSON	b8e8670e8fd79a3ae79f462ac351f1d39a26cc89c4ce04fbb3e21f9645f9c228	-
functions/purchase-terms.txt	1-83	Textkontrolle	005b471e91bab78f83194d2852fe684d6e646a80b0e245a435aea7de316b66d3	-
functions/scripts/local_guest_media.cjs	1-62	JS-Syntax	ddd6d46e5609115ae7a8fcb8080bcd4cfb2278b4784e6172cbe07d3d2b9ff411	-
functions/src/accountErasure.ts	1-450	TypeScript	471136b91cbaa94a103628a661b7df025344195dd3cbfc8aefe226e0cbcb3818	-
functions/src/adConnectionVerification.ts	1-113	TypeScript	b6aea26444cc8ee76fdc44cb331e708af34a69344d4d3c95f8057933e85ad8f1	-
functions/src/adConnections.ts	1-153	TypeScript	a02b3fdcc401fefa8438228c50944434d0d3f32d10af2199046a4d5e27a914a6	-
functions/src/adPlatforms.ts	1-159	TypeScript	5b8d5598a12f8306a7acc32a26faab44b0fdd290432b6457b9635476e581c5b2	-
functions/src/adProvisionTypes.ts	1-38	TypeScript	18fc4e706df6397fa75746cb5d01a22098b514dc2007e8d7db2a7da4a773b0d4	-
functions/src/audioWaveform.ts	1-88	TypeScript	a44ffd998108e357a3be52cc914b7c69ad80463e3b310e950178363cd25a5d6a	-
functions/src/avatarAccess.ts	1-447	TypeScript	ab7e6d3051776ab0ddb7448f76e6085c1b777be97295b2aa3aa0b4b9bbb820f8	-
functions/src/avatarBundleEditor.ts	1-179	TypeScript	8eb90c859a7b89fec3898466b5aed7a7095feb118487a7506683e30ba3f57ac0	-
functions/src/avatarBundleLimits.ts	1-2	TypeScript	d4d75dd76943302fbbb6627b7310b6e7eb35a942bca839bf47c5e5916cafa514	-
functions/src/avatarBundleOffers.ts	1-83	TypeScript	0abe09020a43e1f23021335db1bb63fbcd718f049c0b6583a64a26695c010da6	-
functions/src/avatarChat.ts	1-219	TypeScript	70b601f220fe6bb771078065ea2dfe7ef6dfe9c633bd0a4b67aaf07640358c6c	-
functions/src/avatarCommunity.ts	1-124	TypeScript	35ba28c2abc371220499e40631e21c63479c781c0da64515ff0a5d3dc6ede3af	-
functions/src/avatarDeletion.ts	1-365	TypeScript	c0ca07fffce79b62161c05fc2063e6fc15737c4c686a8938335a7207233ec763	-
functions/src/avatarFavoriteMembers.ts	1-68	TypeScript	0ad0c6b00358729f2df46a807df36d4ccd4e52a92bfb8f205871546096b5301e	-
functions/src/avatarHttpAccess.ts	1-49	TypeScript	e30a322d09b9098894229aaa1d766c6d638c36c14a9ab48ae06f79608490740c	-
functions/src/avatarMediaRevocation.ts	1-228	TypeScript	7a1d2e8225a9c3f7af079105b7fdd7276ec9a6cfa3f2a0155163a2831316acd9	-
functions/src/avatarMemoryFiles.ts	1-496	TypeScript	bd085e0c0e45dd938571948cb94274f3fb1cac2d48e4e71685e550718b52b5ad	-
functions/src/avatarModeration.ts	1-186	TypeScript	75edcd39f11d742b017fde093ed16bbc41db25853b0eef9e52dbec55ac5eb6bf	-
functions/src/avatarProfileFacts.ts	1-25	TypeScript	1e9da093951986bf73786d1b276d4f98c6add8e7381d61ba930f04b6a7a14b52	-
functions/src/avatarProfileIndex.ts	1-43	TypeScript	60bf3ab2c679bd250466f8888b82ea7784a422e51cefa9959406011b995aa4ff	-
functions/src/avatarPublication.ts	1-32	TypeScript	c929217edbd6ed21b174073f0296623f534a183fdf91237a1a9eaf6cb566b00b	-
functions/src/avatarTraining.ts	1-763	TypeScript	4a98bf2affe561af1600c40dfb323fe16b0c9c3a2a3aa594f64a8a4f27e71e88	-
functions/src/campaignAdBooking.ts	1-471	TypeScript	f1b09f403335c23b0f99f57dea2bc18f2e521bdb91a49a7c3f3d5907d92e5505	-
functions/src/campaignAdMedia.ts	1-111	TypeScript	b8e83e5f413e8d47fe6c2e71c564b60dda8bcfb594b40922fecff79179f47701	-
functions/src/campaignApplications.ts	1-82	TypeScript	d23d97da17b9f8a681a8e0ab66b56018e271ddb3015485a75d08c61ed4ade7f2	-
functions/src/campaignArtistIndex.ts	1-253	TypeScript	ed09e7ad9d42611ccd13ef5a6a21406980d3df25419fc00917ac836a7576d4c4	-
functions/src/campaignCart.ts	1-969	TypeScript	0f240bd7318aabda0ea788f662384f5229500cf7a11f9234f323a1419f6874a9	-
functions/src/campaignCartAmounts.ts	1-19	TypeScript	e4e21c55678d749483529732cba0b207fd4741cd433fc73ad41cea4b453dad8b	-
functions/src/campaignCartMediaTax.ts	1-49	TypeScript	e02e4befb34169e9bd45b76e65901530aa1341d63b8b95e7c4417f67dc6d027d	-
functions/src/campaignCatalog.ts	1-76	TypeScript	a7b7144e7af98f8e97062747d1f46919b48e89bc295fd7666805dd34f40b1e36	-
functions/src/campaignDelivery.ts	1-296	TypeScript	1830e087a03a4588c5da4d85313df7ea9da2f312f479bf518b0016e3682cb95f	-
functions/src/campaignDiscovery.ts	1-153	TypeScript	ab27c19612e29f74a960ce0093a0bc7647870ca79efbe5de2c3d065f8d8b5b36	-
functions/src/campaignDownloads.ts	1-131	TypeScript	0cdc45fc209a607ddcd45a539d863c0f6ed772924c3d5e4cf1f33114d4c67e18	-
functions/src/campaignInvitationChanges.ts	1-54	TypeScript	c939d3902d6d77dd36bdf1706ca5f8979e0a783877f22c1ba543032c971783ac	-
functions/src/campaignInvoices.ts	1-114	TypeScript	1aa970403f947f7d1be303bc4da5519e7f2cde80e52892efa9565888b0e74f6e	-
functions/src/campaignOffers.ts	1-300	TypeScript	991ceeb6812f5988f6d1e1b712d73c2a8f97fe46a63f4c7add28985f4a3560c7	-
functions/src/campaignPayments.ts	1-439	TypeScript	6693d1b2ed4727d8bc0ec83494db23daf9c47eee8e00c421ca538661ea7c4aa0	-
functions/src/campaignPrices.ts	1-77	TypeScript	c7dc116a4e5386e8f753fb991f47bd4817ed310b627c382bb0a9881518aca6c3	-
functions/src/campaignSeats.ts	1-172	TypeScript	db24a55411aa7b89d1327db951b0d6a1c8d963ced12dbfa531fe793e3c47ab9e	-
functions/src/campaignTestCheckout.ts	1-59	TypeScript	dcb815465d1265ef8b8c35bb28a8c0be8aa998674c16cd9c890a9f73083223d8	-
functions/src/campaignTranslation.ts	1-68	TypeScript	76d195347e3ee850eb6104f7fb86ca8322c5f5723578ddc35799688752d1fd68	-
functions/src/cardSetup.ts	1-19	TypeScript	3d95a8642d56ae569836bc809100162bf82fb6e5358a4a9fffdcfbe22d2ea0ab	-
functions/src/centWallet.ts	1-41	TypeScript	ebaedb1bd0d355179a36ae75d55d45d879013dcf83bd722a51e195c51e1a3065	-
functions/src/chatAdProvider.ts	1-64	TypeScript	dc608de080515cd5e58e460936e224f9600b4b8b96fea74768c4a318025b647e	-
functions/src/chatAds.ts	1-111	TypeScript	eb4f494f6ed2a7ae3db46cb2b64383e99f93edd46e3eb32a796403131060756d	-
functions/src/chatCapabilities.ts	1-1	TypeScript	305adda1dce152c90d33e19a675c4f32c2e021b08dc4eeb085d0037187fc6a6c	-
functions/src/chatTurn.ts	1-122	TypeScript	b48e37b40d74390816495dbdb8b3663a4966fcfcf94527e3e29432ec2db841b0	-
functions/src/circles.ts	1-413	TypeScript	6ab0fc9c77c28a148bd1c865bcd98934c684b04e9339d7fdc2f89be0fa103ce6	-
functions/src/commentNames.ts	1-81	TypeScript	11aa7f6953680c9e37f9970f509a77a68d2c3129ce0c0599146744de42e8f23b	-
functions/src/config.ts	1-49	TypeScript	1c2ced1d5c5fbc08932cacd6deada4628c979a6d0bc0e8be30c23b8591cf7e84	-
functions/src/creatorAdvertising.ts	1-98	TypeScript	b86c9d554707d8c1af02bd7bd523769c75644e60b0c46eab123c8a61b5b5a204	-
functions/src/creatorLandingPages.ts	1-199	TypeScript	13c82f39282f915e028699acc54a8e818d6b9a50bdd2f3025350e69cabd03284	-
functions/src/creditGifts.ts	1-78	TypeScript	ec2ec8922d29197bb6a227c50205d7cfed1ba6a35e8b99959bef515cca8c1327	-
functions/src/creditPayout.ts	1-134	TypeScript	2f3fd8f0675e5f9843747f39ffee3c46441472c6df2d9b7dae77dc3bb73d6316	-
functions/src/creditSubscriptions.ts	1-186	TypeScript	a0e5998fa98770f98181d54dde78c603ce3715fa69f88a20c5434e434b2fc27e	-
functions/src/directChargeAccount.ts	1-42	TypeScript	d3069ea2f9457d6c319e29fc78438f734693bf0e6303d848d9ba2784100c769c	-
functions/src/factReview.ts	1-150	TypeScript	8831e44efc889bbb5d601228a69c2383f01ac3e912889e7307daec189ac2d2fd	-
functions/src/fanVideos.ts	1-214	TypeScript	9f4ffb75cb3005d67b5215fd4e580bbedfa80c89903b0cdbaf6e5137e34dde7d	-
functions/src/ghostAvatarShare.ts	1-71	TypeScript	03a5eacb141ed8c390b092f836f6d853722a4e0e44e81c88fae932561f16a676	-
functions/src/ghostCash.ts	1-231	TypeScript	6b318125aeec3386be1fed569efdae62646aaf743e1507f72eeb903651caa214	-
functions/src/ghostLabels.ts	1-301	TypeScript	9c67dd528e9c38477cd8ae229aebab64653128d402c42cd1dba61af247dfb579	-
functions/src/ghostMedia.ts	1-91	TypeScript	c0264563c2404a9383989885768f3abae9fd7e5c5dd671a0566948ca66db9948	-
functions/src/ghostWallet.ts	1-127	TypeScript	eb2ab52399da74d52592c428bb9d2058e7c7e9682acfd1ce3856dce98d3abcd7	-
functions/src/gravityChatAd.ts	1-66	TypeScript	409df8f675e1ab3444d5887408008f4c37fa22dc80037d5f2023e65df5b14d4d	-
functions/src/heroPoster.ts	1-56	TypeScript	1d23443c5693c57f8af2bdb5ba577f53e942be80ad9b7c63b0ed53b422b7f073	-
functions/src/heroUpload.ts	1-208	TypeScript	bf9e0f8d556e861771f23aaf0d5fa134714370ac15443b2b80e88d0fea2b4f93	-
functions/src/imageThumbnail.ts	1-52	TypeScript	70386e984399af6e1b112bf3ad591a46c27d09d180a65cab49fc57bad084cff9	-
functions/src/index.ts	1-1315	TypeScript	3642ab6c8357b7b477f52340165d20ecf504f3897ddda5b8e06ec7da1eac6da4	-
functions/src/instagram_thumb.ts	1-87	TypeScript	69c9de72e0230bb4f11c5722eca1a1cc8d3f53c29f8179354d2239e68541012f	-
functions/src/invoiceBasis.ts	1-70	TypeScript	cf5f776f0a51eb4bc082263e6b54ae3b0c5f7362d0a1570f7a809d41b74d7cdc	-
functions/src/invoiceGenerator.ts	1-296	TypeScript	d24a439105ef451436acf5c2cc83cbcbba813d667713b15ea3c184b08cb503c6	-
functions/src/legalDeclarations.ts	1-93	TypeScript	6058db87b00cd5d403551b699b3049f6f25a08994682146fa91aa6419ed33e6b	-
functions/src/libraryDelivery.ts	1-167	TypeScript	2873f64906a7f6f968742d3026971f6e9e1c538260d08fb7f6302e2277796468	-
functions/src/linkedin_thumb.ts	1-70	TypeScript	5854421c31dccd7d79f2bbc77397b17f658780e4893004eedd20de9aa147a9b6	-
functions/src/liveAvatarGeneration.ts	1-265	TypeScript	bc84e5f541cc760f3f11ce1e6dcb49636d4f6fc5ad679313b40e425043bd3d35	-
functions/src/liveSpeech.ts	1-109	TypeScript	a2aaeac263fa1d14245797e371a53f412acc02d42423146b3b4544bc20b0aacd	-
functions/src/marketWallet.ts	1-150	TypeScript	03663159fc5826fb8fbb4e0b45ddacbfaad3057ce2c47827e0b94f0680fee0bc	-
functions/src/mediaBasketAmounts.ts	1-47	TypeScript	c6b0b2c2b167637bbca60a2300b7c9c78ae19909e8132e4ce77fbcfd61ec8c50	-
functions/src/mediaCardAuthentication.ts	1-69	TypeScript	6cfb6a329493c51e5e3ffdcd7371c33563f4735e0f9971d0e8ddbbbdef3d2ace	-
functions/src/mediaCartQuote.ts	1-40	TypeScript	2500193afc2d5f9e213072f82d3f416dbe2b4dfa79edda1a0107ef77f73c2aca	-
functions/src/mediaCheckout.ts	1-533	TypeScript	612c23520b262fa32c0a967b7d2a9bf6a24f1d225fa9f3082ebdc5f3b1def981	-
functions/src/mediaCheckout.ts.bak	1-231	TS-Syntax (Kopie)	f8c65f5063c52f73aeb02cda42702b7bf09779e3a73d400b21d680b7bd2edead	-
functions/src/mediaCheckoutBasket.ts	1-228	TypeScript	4260a293ae71c7f18624d0ab2756fbf760c4cf98673a573692cf820a3998d1e9	-
functions/src/mediaCheckoutReservation.ts	1-275	TypeScript	8f2243d1d0fe41f58e11b8eb9fea662c1a9b306d77c69f0d2657042d53ad13be	-
functions/src/mediaCheckoutScope.ts	1-27	TypeScript	b725e25394a9873feb17a40b634e8aed4f0b482ee8663b9a01635fb03196b4db	-
functions/src/mediaCheckout_old.ts	1-7	TypeScript	3478615d0858af3452277c9dcadce1889c3fde235e22d6c7c3849858fef04b5f	-
functions/src/mediaConnectSettlement.ts	1-224	TypeScript	0f02db6a125310eeeefba3863802b9fe803edac73f404d2632a5e8aa96302913	-
functions/src/mediaCreditStaging.ts	1-42	TypeScript	30d224ec047673d0ec6847ee1e98ce48163e5b041794ff14f31a49dbdcc3ca6f	-
functions/src/mediaDeletion.ts	1-973	TypeScript	e25625aafb081b860c2dc2c213c676b31f0bd101f12d9ce1813fde75447a8459	-
functions/src/mediaDirectAdjustments.ts	1-208	TypeScript	362f01d92f6a4972f52cfef501d8932758fc964bfaa9943ef78d3bd60ed96952	-
functions/src/mediaDirectFees.ts	1-224	TypeScript	e2f5603c09824d51670da21e88550c6a8c32b73f4144d6a174e66a1dd4fe11d4	-
functions/src/mediaDuplicatePayment.ts	1-121	TypeScript	4dcdacd7f94b0ec40fdac8269fd5bb9e25d12da739948eacbde00e4688824d10	-
functions/src/mediaFileRelease.ts	1-125	TypeScript	72981a0294fec371ff131da52808fef1d7f3b71394c844b9ad5355e4d13a9100	-
functions/src/mediaMaintenance.ts	1-317	TypeScript	4e9a27fe66d8cdda2ac06a93ac6ecbc71fdb2eaeee9f230a3f3eabd67bb3e850	-
functions/src/mediaMoment.ts	1-301	TypeScript	16874637a3cb96d8f0a4306c59d49e204ba7b57d67870bd3b87299d597adcfe6	-
functions/src/mediaMusicLicense.ts	1-346	TypeScript	c090e172f7ac675274d8a370c1078785e27cae5745fa8214e8a0cd6e88a0d37b	-
functions/src/mediaMusicRights.ts	1-93	TypeScript	59c76465ae82b416cf0862c79d827dbe05ba7c9b14c13bb5640d974cb342251a	-
functions/src/mediaOfferPreview.ts	1-361	TypeScript	c82a5a3328ca76dcb05190e751ccbd388124a184dcc66975435d129292b36927	-
functions/src/mediaPlatformCartAdjustments.ts	1-133	TypeScript	9c306a54846716df2ec43c28d916993ffdf29b0f3c8bd6783df0af009cd62be5	-
functions/src/mediaPlatformCartAmounts.ts	1-79	TypeScript	884c64327648377b9b79c314ab2e3abbc40be9a069d390acb534c44db807a1e3	-
functions/src/mediaPricing.ts	1-245	TypeScript	34bb10bb557f1c36c6ed51f3f6bddf3863e7b23e52ef39f26929006c8fc0b1f9	-
functions/src/mediaPurchase.ts	1-306	TypeScript	e29563190dd44f68edc6b643aa3706e547a95dfd049d2479279dbc08f4a980a8	-
functions/src/mediaReferenceRates.ts	1-75	TypeScript	39399aadb4bea7f05e733e4f9cac9fd4846295e54df13dcf4fb9edafde4ad624	-
functions/src/mediaSellerTax.ts	1-135	TypeScript	172502febf2daa5d87acee419de87168216e77f7f0b72d65b923cfe47b43e3d3	-
functions/src/mediaSettlementAdjustments.ts	1-253	TypeScript	7cd036dc9b7d0bc6d1c0e606bcaac3d56091c3b29f3c517f04b7962af815043d	-
functions/src/mediaTimeline.ts	1-407	TypeScript	b3bd73bf9432815aac67a7e889fa5f1f7769d43298f50cfb5705b8ea75beb9c1	-
functions/src/memoryApi.ts	1-152	TypeScript	521ac525ce39622ac353475af0563063be974d73de133c5af11ee0ad6c5de37f	-
functions/src/memorySourceVisibility.ts	1-96	TypeScript	6648685288eb26d82cf52fd563ef8b2f9859075c1312f44b4acd60e5af3bf912	-
functions/src/metaCampaignProvision.ts	1-181	TypeScript	5e79c4f68d042bfce2bfc4832c2908a6adbd01e97e3553168a7ead0e40cef5ad	-
functions/src/momentAvatarLabels.ts	1-31	TypeScript	1ffc3bcf80fbad8d9b5c59b9fe4992409a93a59500ba3e83735062137bcbceb6	-
functions/src/musicRightsDeclaration.ts	1-96	TypeScript	e6a56f91d1b6e452f7cd9900a44bbec63fa0b9acd5fea8843fc24767a33e8f78	-
functions/src/negotiatedSellerFeeHashes.json	1-38	JSON	b5c9ecd259ac4e9338ffef4873cb4be58946ae4d35f81210236b04eefb9a1475	-
functions/src/negotiatedTariffs.ts	1-101	TypeScript	451ac43364bb76a55605da47b8e09cbe9e50d110766a6aa181db3a8323d83ab1	-
functions/src/ownerAvatarListIndex.ts	1-119	TypeScript	a0a332851724c7d5d4a93ae442859a594994e2a533efaf549fbfd88acd41edc5	-
functions/src/ownerStorage.ts	1-271	TypeScript	9415ef01567e8bc9d3b1492598058f0c9b9d2e67c1b42b92cb291b298d876d05	-
functions/src/paymentMethods.ts	1-158	TypeScript	418feffcb20a081034d938e19fb42daf224cc8f401ae5fe48f7636f39d75aa81	-
functions/src/pinecone_service.ts	1-476	TypeScript	ea2f29f7255beb020ed52bd95608dccb9cb6d4e13085fdc39faa333e0cf26a44	-
functions/src/premiumGift.ts	1-48	TypeScript	47aa55ebbe5ba18700e1ac26b3236fcd51285aa79a807aaaefaca397384125d0	-
functions/src/preparedAnswerIndex.ts	1-46	TypeScript	1fbaca0aaeee1037cad52f1bb31779194c72398936ffc87b94380dbc5673b705	-
functions/src/preparedContent.ts	1-247	TypeScript	af1f2a4225887a4a934b8be8625227f6b4c885e51842a8426f309535dae3d8f3	-
functions/src/promotions.ts	1-382	TypeScript	ead69b15c2e16bb471e76132c3557a7edd195ed14a55c21ca08f0eae825a86a5	-
functions/src/providerMedia.ts	1-80	TypeScript	05e17d2ce7c77403b86383543ef5ab7bacded4a51a3876c2124100a2eb871db5	-
functions/src/publicAvatarDirectory.ts	1-455	TypeScript	2c398f9dc7a897ff46ef24f92ba3b2ae176e258ec571cf1b78c3489b0d04fbe6	-
functions/src/purchaseConfirmation.ts	1-212	TypeScript	a22c96fd22da539894a0e3032f62f88e095f45d187a3a7ccfaaec14d4cd7c87a	-
functions/src/rag_service.ts	1-273	TypeScript	cf552019713b7cea74391301b6e076a317eb95b27888c41706f5882ef0e6c388	-
functions/src/runtime.ts	1-20	TypeScript	43263bab9b803667b8668ee4dca5c2224c24428234c6bb613a78be53dbef9798	-
functions/src/savedCardIntent.ts	1-53	TypeScript	dcf74427abd126f4f37bd79d63d93a73ccefab1a58a5a0205c9d8b9f23c80dfa	-
functions/src/searchGrams.ts	1-15	TypeScript	e31e64865b8b46d450b7a60e53606c46f9a6de565923cf2abea80a3443b37117	-
functions/src/sellerDisclosure.ts	1-96	TypeScript	60a2ff1dcbc8f617d96be79619b6cc819125f71634f97043158b9f8e1f31a7cf	-
functions/src/sellerFeeTextHashes.json	1-38	JSON	709981efcb75fe228bded3ab10addfa40c88e1c66313249fb5c4faede56c4e51	-
functions/src/sellerFees.ts	1-26	TypeScript	1fb8f2f8d251d1a9893bc85ad5707c3b638b36229d77f8f6879c15e275eb35d9	-
functions/src/sellerOnboarding.ts	1-173	TypeScript	b55a8add6dc84fc100b0f130d3b8c3aa1a5779e467517ab8af13935cd48bd685	-
functions/src/sellerWithdrawal.ts	1-158	TypeScript	8b5292331e500c8f34da13d41c4de8093e06788736df420f9f34233078ad432e	-
functions/src/serviceCredits.ts	1-168	TypeScript	9bbb189f61d3bd48e6250a3099c8f96eb3891966cd989a26fa65655732e1b5d2	-
functions/src/shopCheckoutRecovery.ts	1-20	TypeScript	7c025cc21bf92f1ccb7891458042e3b9c9e135f5f1cddefe60eadc0edd405710	-
functions/src/storageSubscription.ts	1-238	TypeScript	48304bb0d29881f17c5c0820ba2629559935896a3e24ac7b13dff606bca665bb	-
functions/src/storedVideoPreview.ts	1-32	TypeScript	313a2629c8ef948ab9c0e9089aed49a31e87c0dc855072fd9c642b87da2f33a7	-
functions/src/stripeAccountOwner.ts	1-105	TypeScript	1b52f1418b01bbfe6e712aa60de7927079c7ffa5c2480df6294335792ce56e6f	-
functions/src/stripeCheckout.ts	1-370	TypeScript	070c0f733b17262ec094aaabb3feac051c8cb002ca2dcab1cba0c74b92fdd02f	-
functions/src/stripeConnect.ts	1-359	TypeScript	94c8db3a9c5c2450a2b0b338a83734b0145c1dbf5e6f7ef8bdd1ae4dbc2be022	-
functions/src/stripeEnvironment.ts	1-91	TypeScript	16105c0019188302a37a94e5cf34303ad12df755ab7a459c979a453dcdb3cad1	-
functions/src/textToSpeech.ts	1-123	TypeScript	08370af978ddab918a6aa49a30df98665af663bb9c814a0968e35ea8594abae2	-
functions/src/tiktokCampaignProvision.ts	1-261	TypeScript	19c1bc5127fcb8a55cbb720fbeb4d839ea7ad000e52d8337354bddbff5de17da	-
functions/src/tiktok_prefetch.ts	1-137	TypeScript	90295a0892fb1581d251f4d6b522bbca97d50026bc36afdc48a411d8a6e261aa	-
functions/src/timelineAds.ts	1-557	TypeScript	9e2407766697f8e19f72ae669ca913c696c45bbc9182ce389e51937ba60aa13c	-
functions/src/trackDuration.ts	1-68	TypeScript	90e489c83aa57197ac499c671027aa006c95a4385f1f9c747e0df023a3b225d7	-
functions/src/trimVideo.ts	1-137	TypeScript	621cff0481080f8b71dc797efb7e226562de947ca814af29244f16f8516eaf64	-
functions/src/verifiedStillImage.ts	1-102	TypeScript	497e6fd223aa1e94ddfd784ef21ee86c93146700c37d20144ec5cd1e2853d8cc	-
functions/src/vertexAI.ts	1-227	TypeScript	5c73fbc78f7d698643ffd0e421b4ed1f1946cf3ede05f4af2b0cabd4fbf7a3a5	-
functions/src/videoPoster.ts	1-185	TypeScript	38c03d7a12419d1577158be3610a82a3ad7c80465fcbe4d4c823c3c9c6a64518	-
functions/src/videoPreviewJobs.ts	1-128	TypeScript	cc4caa89f02600869637b7b438b0dada61c42d14575f2b3809bd842abc9af527	-
functions/src/weeklyMediaMaintenance.ts	1-91	TypeScript	d236a5327afca03c9316e04a4eb32d8281341daafd0a77b9dc751d7190b4a287	-
functions/src/x_thumb.ts	1-165	TypeScript	d22abd9e2543482e4d4e0e76520a5015b7ac9dcf179c1a27a282b21e96e3ba55	-
functions/test/ad_connections.test.cjs	1-104	JS-Syntax	addf3988aa9ed6653bd60090c8c22415fff757a97e77ee2b9aa6713c441bd432	-
functions/test/app_navigation_browser.test.cjs	1-1177	JS-Syntax	922f785087bd4e5524d0bfa77f89dc1c0d4f6881145d4380741f31796baf5e55	-
functions/test/audit_runtime.test.cjs	1-115	JS-Syntax	b7254a11e1abdb0e35764b58037d6a0b56c3ec8302f19ba841afb9d467526dec	-
functions/test/avatar_access_moderation.test.cjs	1-647	JS-Syntax	75836dee6592583e4bf9836bcf079f23b8ea1cf223f6be31b25bccc8eda281e4	-
functions/test/avatar_bundle_checkout.test.cjs	1-786	JS-Syntax	9b6c492371778ced5261f6ddb30c78c941d9336ea8929aca527c75732edfbd7e	-
functions/test/avatar_bundle_editor.test.cjs	1-107	JS-Syntax	e4d39170d28262d2401a10b7841d40ea558e830c76ee1a8ee96c76d575c5c4be	-
functions/test/avatar_community.test.cjs	1-118	JS-Syntax	1550514641cf37bf0f422be8a00d4eee0058ba3fcdcde7089d1d521525eb0dc2	-
functions/test/avatar_deletion.test.cjs	1-156	JS-Syntax	a5f7c3347e86b2a6249adf23132eacf5a4e3837015a63f5d77c839c67a1f2af8	-
functions/test/avatar_memory_files.test.cjs	1-378	JS-Syntax	bea0346bdc1ec95936bf30d44868e16d749d98db7f9129b987217fb6906ffa6a	-
functions/test/avatar_profile_index.test.cjs	1-84	JS-Syntax	402c2e0b83ca43205ef5566e636946c37feae0f27b73998bfcd275859ca9b9d9	-
functions/test/avatar_training.test.cjs	1-955	JS-Syntax	e07c92a34416dbf18907c0f03abcaca4dd23934034eb8970c5458bf00a3a0e06	-
functions/test/campaign_ad_booking.test.cjs	1-403	JS-Syntax	b6d0cf0f1e19f51276990043e9df83e1bde7107a327911aacbc106ccb0237128	-
functions/test/campaign_ad_media.test.cjs	1-29	JS-Syntax	e25121ba7b38f502c2859c70160837302c8eb3fa99b8fd48140c4197600c0828	-
functions/test/campaign_artist_search.test.cjs	1-53	JS-Syntax	b99bb5cf2334cd34e980e9080b31a23a8dcfca5ed14574d1ee3efc169b4a8350	-
functions/test/campaign_checkout_session.test.cjs	1-144	JS-Syntax	7937afd623dd66af216bf32f9f7474637680bed03d48490cb1b023a528d65eec	-
functions/test/campaign_downloads.test.cjs	1-382	JS-Syntax	a813c8e90daeb72de34f83ab979d227b3ad2b91d6d872ccd7324455ae4b5db44	-
functions/test/campaign_editions.test.cjs	1-1328	JS-Syntax	f3f2f187f7282aa7bc06369aedde40eefca897638334ceb52a3a1ce328113d81	-
functions/test/campaign_invoices.test.cjs	1-76	JS-Syntax	e64249edaf4c9dcf0579b529210cec71dfaecf026b814771e3a7eedfa76f38de	-
functions/test/campaign_shop_locales.test.cjs	1-70	JS-Syntax	9fbb4ba7d26e5217c2bad8870be89bb02c64dc560fb4726b720485797499d218	-
functions/test/campaign_storefront_browser.test.cjs	1-919	JS-Syntax	c9617770c2ac90112dc8974b0a242247fe8642d41425905c8c8487fcf92ed563	-
functions/test/campaign_test_checkout.test.cjs	1-87	JS-Syntax	30925782913f992863eeda7eca8c2d5e4f694c7ccd412f35762c678acf274eb3	-
functions/test/chat_ad_report_browser.test.cjs	1-65	JS-Syntax	a08e7146123cf954ff74d320101eb338381de22056a0d8a60efdb97e475144dc	-
functions/test/chat_ads.test.cjs	1-175	JS-Syntax	4d9c31c246783a271e09fea89261a3641f1e7bc7704d6ab3eacbd19d454c7510	-
functions/test/chat_retention.test.cjs	1-133	JS-Syntax	effc2667de28594323fd1a26df821456beaf6e8856841a911b25f707b834ef49	-
functions/test/chat_speech_confirmation.test.cjs	1-38	JS-Syntax	3682901c550e4c7ee973a2725e13902efceaf9e96978e6debc40022732e6dad6	-
functions/test/chat_turn.test.cjs	1-264	JS-Syntax	b145d4dd132244acaa7469523c1896c182f6068e744ba55479e449cbc675a88d	-
functions/test/circles.test.cjs	1-249	JS-Syntax	bdc169afb518e4d2604288c9940c793d8d37a84e4ca8dc70513ee76b350b175f	-
functions/test/comment_heart_rules.test.cjs	1-196	JS-Syntax	89484eabafb5ac9364eefd40f4d58c53a490e8fc5e40032fd29cf94b8605769f	-
functions/test/comment_names.test.cjs	1-115	JS-Syntax	ba87cc3660fe5550f80bcb8fab42caf0e343aeda63a8ce96ed13c3408ee73519	-
functions/test/creator_advertising.test.cjs	1-94	JS-Syntax	7072454f17488042b109149be59cbb824781462a561cb577559340281158b0cf	-
functions/test/creator_landing_browser.test.cjs	1-975	JS-Syntax	7fefd07b2185cb0ebbd7e864b8df090303842e91a2d730519714c192c3575b88	-
functions/test/creator_landing_pages.test.cjs	1-211	JS-Syntax	a51dfbe825a517a555bffba38858db34bbdefa90b82ca8fd1526612afd2b0f7a	-
functions/test/credit_shop_payout.test.cjs	1-248	JS-Syntax	7bc04838d653f89fec853f625f6d3624dbba2ec1bfff1ee5ed07cdc4b6c65e97	-
functions/test/credit_subscriptions.test.cjs	1-239	JS-Syntax	e2b0e290a2df5b200177d382cc19277ee57eb03364ac70fdbb729107cc4b06be	-
functions/test/direct_memory_text.test.cjs	1-86	JS-Syntax	ff38b6374b7b1394a91802eb70909b24c360d6839ddbaedb96f49235530d686a	-
functions/test/fan_videos.test.cjs	1-187	JS-Syntax	ab13b77f43cf40563a2d1e44d4bdb0353e0cb5b2a6e8894c67b405a2cda5a12d	-
functions/test/fanclub_runtime/index.cjs	1-10	JS-Syntax	01bcb35d2cf904e0fbfb52cb94b23baf90405c789c7c35ca1a8a52f84a67f46c	-
functions/test/fanclub_runtime/package.json	1-1	JSON	bd769bd5d10f974910e9813de779cb64b2a5c225093eede9492e925a2419ca4e	-
functions/test/ghost_admin_browser.test.cjs	1-63	JS-Syntax	93d0376f46a9c16c5b9723f93fb76a4141111e00e45abed3d184c420b3952298	-
functions/test/ghost_labels.test.cjs	1-266	JS-Syntax	849bdcbf2bfe3e3f4210d8713ae6a6b0a73bc05fefbe4985b1fea1868b79d7bd	-
functions/test/guest_avatar_discovery.test.cjs	1-104	JS-Syntax	9bcb8193884706d9f70f54cb9063e7bfc476c94bf45f2a1e7464995ce78d7391	-
functions/test/hero_upload.test.cjs	1-256	JS-Syntax	fa608e9a82fa91bc940cd74a6f27052e9f9430fdf0b04882c9fa6a9eb80f762f	-
functions/test/legal_declaration_browser.test.cjs	1-69	JS-Syntax	c68bf7c175ae3231f855942506356947d01a52618dd7a889da59b5291bbc9222	-
functions/test/library_pages.test.cjs	1-92	JS-Syntax	80028cdfc6489eb838369a873f1c64074b4d1de9ab58ec4850a9c9e3a042cf7c	-
functions/test/live_avatar_handoff.test.cjs	1-314	JS-Syntax	2c4dc0d8b9a7e91ed82a6f66ddc50c9013639ecee01895dad86db164d8630b25	-
functions/test/live_release_checks.test.cjs	1-898	JS-Syntax	4ad0135f8ee5c6a7fd82246110e52cd615a20385fd3afba50bcf7f63ff368c32	-
functions/test/localMediaStripe.cjs	1-152	JS-Syntax	084c9ce7e734416c972dc5680c1e5934878cfe9ac60f8d2b7d323596c3c9734d	-
functions/test/market_settlement.test.cjs	1-114	JS-Syntax	883b05497e333ef3b4b901383088c5f98ceb46e442ea6fef8d68f899b39b0b12	-
functions/test/media_card_authentication.test.cjs	1-148	JS-Syntax	7f5df345638781cfc5d82fa1587d56ae0d8fd38ad93f6d120026adb85d9859af	-
functions/test/media_checkout_reservation.test.cjs	1-236	JS-Syntax	4490dfeaa22421a5962744b06c6e82ee9819950bea3ada530d98bb7748b0adf0	-
functions/test/media_connect_settlement.test.cjs	1-147	JS-Syntax	2afbd5216339f248b2a9eed635246b0da148e336a97126af4222740a40f30d3e	-
functions/test/media_credit_loss.test.cjs	1-46	JS-Syntax	5701cd760db6267fa41a59d2b83df74b9ca047f149c1de16d82c6ff95433d27c	-
functions/test/media_credit_original.test.cjs	1-338	JS-Syntax	43984d6292cc85d860acfa98cb25365ab2cb81279d5e517afe4f205a6f721fa5	-
functions/test/media_declarations.test.cjs	1-123	JS-Syntax	0ce84740e8f9f51a7fed1db6010f4be5558c9df6000a47e3615bee6ead3e1d63	-
functions/test/media_direct_fees.test.cjs	1-211	JS-Syntax	9458b5fb3790eab600da4eec9d447838d5a929dd736ad96e43294403cc6da9e1	-
functions/test/media_invoice_library.test.cjs	1-136	JS-Syntax	d0c7d85e76045b66842587d641d2d8554433d5bb4ff1c72218b802657c869d3f	-
functions/test/media_maintenance.test.cjs	1-423	JS-Syntax	5480b0f799bda30149bac483a13ace69106082708a1db1f25b233f8329ae0fc9	-
functions/test/media_music_license.test.cjs	1-223	JS-Syntax	6d462bfd185d5ba1c84fa0cbf3f3d29a56ce8e4a50750b0327ef59c0aef8a65e	-
functions/test/media_music_rights.test.cjs	1-200	JS-Syntax	2c0c787ccceb0735fabd04bd1302e5be9b475f37fc01ad1e5ebc8a0a079868f2	-
functions/test/media_offer_preview.test.cjs	1-248	JS-Syntax	ec44f509afa42c6ce2ade50cba3d9cc7f321e9e61fdcabf6a03e4ca40bf0031e	-
functions/test/media_purchase.test.cjs	1-300	JS-Syntax	a44651be4bd237a7b066767c518d9e67b65a89ad6a1297c32ce3e97bcd1e67ae	-
functions/test/media_timeline_legacy.test.cjs	1-131	JS-Syntax	5c0c87fddcd9e1c8a87d4a6ccfdcfcc851523f7507569c8538181ef50bd422ae	-
functions/test/memory_retrieval.test.cjs	1-43	JS-Syntax	baaa552cca3d8e67a65e2b317eea654bb1c5a1bd416e1ad3f9d2a553aed3e049	-
functions/test/meta_campaign_provision.test.cjs	1-100	JS-Syntax	a7988a056a182f8c7c94f42c590d8d13e3171c896d1a3b82f127427d90431434	-
functions/test/music_rights_fixture.cjs	1-28	JS-Syntax	276b70535ae651e8c7f7648d49d1b66d2c634768f69fde26aa906498f2120849	-
functions/test/music_tariff_admin_browser.test.cjs	1-88	JS-Syntax	c09de32d7c6bbdd9cb9c357111c13c615c2aad3772c33e0c0fa391f0f38ced4d	-
functions/test/negotiated_music_tariffs.test.cjs	1-256	JS-Syntax	0bee5336936a9b23ae5a1a0e7e42ef523f55dfc4092109cbf610ae7badb54645	-
functions/test/owner_avatar_connection.test.cjs	1-425	JS-Syntax	6a8f00c6e6bc151a19b1bacaa14cea5c1bead4d430ac27f64ff3c677327fc9f3	-
functions/test/owner_avatar_pager.test.cjs	1-64	JS-Syntax	f5b6a4d3a22213ff721b1cb0265c389a5986d15a48127de84a7cf14e50a48126	-
functions/test/premium_gift.test.cjs	1-158	JS-Syntax	236b7b25fe8f5f89f89c435ae56f783a500df9af73b7c1937afce4f12adf7159	-
functions/test/private_video_cache.test.cjs	1-168	JS-Syntax	2a1606e9eee05f12332293f5a4bd95200a544ecff499170c67e35ec0e49f851d	-
functions/test/profile_access.test.cjs	1-122	JS-Syntax	3bbf8860ec7b710599cee3ff92b94ade231b4d52f794bf2166478640cfaef1f2	-
functions/test/public_name_search.test.cjs	1-257	JS-Syntax	88e6d363575887323c4d10493313790ad84ccee42778baad22e060e0f9d5e7a3	-
functions/test/public_owner_erasure.test.cjs	1-159	JS-Syntax	2eaf9f77963753265373e0b0ff19571d9b9b6857495451789380c2864fff4f69	-
functions/test/purchase_confirmation_delivery.test.cjs	1-119	JS-Syntax	fcd9450123513aa9d590705a7082ee214ab7db7bd484b9b10ffc9a33109ea234	-
functions/test/raw_memory_visibility.test.cjs	1-32	JS-Syntax	a9b0dffdebbab3c25f8f9c9900f6de9f4767ee7c0362c02bb773a7d10c6844b8	-
functions/test/seller_onboarding_wallet.test.cjs	1-226	JS-Syntax	986096d0abc7d284501132e68db77ffb9556ac49ce5b8b22e0c5781a7614906b	-
functions/test/seller_timeline_guards.test.cjs	1-196	JS-Syntax	de106bc086d683e60f3590b392296664adf8fbee3896eb73cd96c11aeb1ca36c	-
functions/test/service_credit_refund.test.cjs	1-17	JS-Syntax	ddbb86a882c0ed74191799aa954ce26d903770796cfd17142650a19d674bc264	-
functions/test/storage_erasure.test.cjs	1-146	JS-Syntax	d4af029977cc5ac1f68cc2fb5c1e821b92d6e7170755b8f11dc4be6d731bc142	-
functions/test/storage_legal.test.cjs	1-261	JS-Syntax	9dc7519af2d01a1ecd089d817bdcd195c346ba7f112e6abc64e4374f5e6ae2ec	-
functions/test/tiktok_campaign_provision.test.cjs	1-194	JS-Syntax	a3c80455cf2dabe025effedefa0c65275ccea6b8e658a539f5b5888d794642ab	-
functions/test/timeline_ads.test.cjs	1-153	JS-Syntax	b3718f60ea51b81a42662837348ffcf18ca6041a42d1ca9cef9e53b68dfea231	-
functions/test/trim_video.test.cjs	1-70	JS-Syntax	af2e85a2ddf6102344b9cdf9b46c009b3d8721c528fa27b70617eabba01c083c	-
functions/test/x_thumb.test.cjs	1-60	JS-Syntax	b34f18ce8ecc9cb90a06e30fb69be309d2963f40293d68a0571a89a659ce7fc8	-
functions/tsconfig.json	1-19	JSON	4e7e27eb76c661838050444f43de6c7412642dee9321ca6b9b31e7c6fa466768	-
functions_memory/.dockerignore	1-14	Textkontrolle	c86962a38d9b6d4f0631117dfc0c3f131bc15dd94e95fe2d290f63a6e5512c78	-
functions_memory/Dockerfile	1-28	Textkontrolle	be1ba25b73a4f51fdbcdb9eb9ffd54b3bd8b65e969b9de324d902baec6837341	-
functions_memory/lib/index.js	1-34	JS-Syntax	1cda661e7d311cf45dcc9231431edddacb81bd81e0d85bfca321f0d9bc0efcda	-
functions_memory/lib/memoryApi.js	1-194	JS-Syntax	5cb715963bbde5277582e52b40f1f279b3fccddc856b5f5ae73a1c4fa18d9707	-
functions_memory/package-lock.json	1-1965	JSON	c340d9185dd47ebabb4b3f6237b59086a48d011b4718957f866d956f9ca586fd	-
functions_memory/package.json	1-23	JSON	7895a90fced47f4ca509d0530c1bd118e21c998c13844b8958a7a653c3da18f3	-
functions_memory/src/index.ts	1-33	TypeScript	9b7f3cb6a7b425f915efa8b84ba63d86a3b61328325c460ba7d86295e2c61185	-
functions_memory/tsconfig.json	1-16	JSON	46ff1b849b3db184aa63fe4a615ad9d4ffac684e71c85f1260b1b872e343ff97	-
gcf_memory_py/Procfile	1-2	Textkontrolle	3e0de8652e41763c5076226a65d6d680bbd2046eeace6fc2dc7ae45c54d2f332	-
gcf_memory_py/app.py	1-52	Python-AST	beba4d9a25c88373155c2ac7cc3f33f305e88a7950e5d737ed34e05740132583	-
gcf_memory_py/main.py	1-31	Python-AST	584d97a69ce7e0c07a6375644ec12bf2a1d8a5e29ab57ec14e5f15ba0183381c	-
gcf_memory_py/memory_import.py	1-285	Python-AST	faec9a5bb74f99fc7146995a6753ce7f9006808cb94fc705710ea81e8c5df75d	-
gcf_memory_py/owner_access.py	1-25	Python-AST	7e712bb224e2db53bfdccc917a528eb94a3556b97204f16aba8e89ec98fc7c8e	-
gcf_memory_py/requirements.txt	1-4	Textkontrolle	6d20a2df6cfac7d4857f1dbb997c9cc0561457e5101ff0093ba413097e4dbaac	-
gcf_memory_worker/Procfile	1-1	Textkontrolle	a9437bd104d17b96dfc9819e1f91f83c05fa65906b7c238693f9b59b60606162	-
gcf_memory_worker/app.py	1-31	Python-AST	f5186b79bf1cb28a69ee1356e1bda86f21d2bd46dd32b7b22a6426837fcce054	-
gcf_memory_worker/memory_import.py	1-285	Python-AST	faec9a5bb74f99fc7146995a6753ce7f9006808cb94fc705710ea81e8c5df75d	-
gcf_memory_worker/owner_access.py	1-25	Python-AST	7e712bb224e2db53bfdccc917a528eb94a3556b97204f16aba8e89ec98fc7c8e	-
gcf_memory_worker/requirements.txt	1-4	Textkontrolle	6d20a2df6cfac7d4857f1dbb997c9cc0561457e5101ff0093ba413097e4dbaac	-
gcf_ots_py/Dockerfile	1-22	Textkontrolle	d8199ffe8c7ee10721d7d7fc07ca2131b1cb3bf049949e3170ef70208baa30a5	-
gcf_ots_py/Procfile	1-8	Textkontrolle	4c9db4db83a0d62f768a1ddaf68328cc0e36e0000fc21ef28a459994d621e3c4	-
gcf_ots_py/app.py	1-89	Python-AST	54cb95d989ea8d28d101be298832b5886e10f876bb343a0118464186ec993667	-
gcf_ots_py/requirements.txt	1-6	Textkontrolle	2f068f27985d5ae5835cd9dd6bfab19f3eaa984f09ea9f48ae4ef857596c3e72	-
get_access_token.js	1-14	JS-Syntax	0b8cbcf815c2b5293642e69f8509a1d50c85ad31ffa1a306f03ee424ecfdabbd	-
ios/.gitignore	1-34	Textkontrolle	37380775aeb2499662b7aca80f4ac4c95ae827c3ba2bfa179aa3e9af4812c623	-
ios/Flutter/AppFrameworkInfo.plist	1-26	Apple-Format	91b8d35bd9c88b43ae0eac8348f9b57d2f3e209a4500e6516b18b459b7e3f2be	-
ios/Flutter/Debug.xcconfig	1-2	Textkontrolle	690b8a8b1ae15ddd29b241429963e971bbc6720ab22f154cf8cf6b085b6d4925	-
ios/Flutter/Generated.xcconfig	1-14	Textkontrolle	6b7d0cf833758e21a3d326ceead533cfe53fb38f86b9e327b2950f1f9339f4a1	-
ios/Flutter/Release.xcconfig	1-2	Textkontrolle	75abb819a9de1e0e41c835e7307bc64a506cac25a9a5c0b0d8253fa1c3d5d422	-
ios/Flutter/flutter_export_environment.sh	1-13	Shell-Syntax	b38f696417451bcf089f0c1da72ce242d3fba4cd24e474b7b317ed635ad7fecc	-
ios/Podfile	1-126	Ruby-Syntax	7823d457cc2836c08c8554dcac91cdfb6d15efa6b52d13eb93949bcb717b87ee	-
ios/Podfile.lock	1-1805	Textkontrolle	fd1d0bad1776c075348736fd1242cdb00759a6b5e538acc2a66af514b00be1f0	-
ios/Runner.xcodeproj/project.pbxproj	1-795	Apple-Format	3f2537cbe5c5e41bb3d89e4d620af9fef9d92c3257d15291deed79710cb9dc21	-
ios/Runner.xcodeproj/project.xcworkspace/contents.xcworkspacedata	1-7	XML	7f3b00b5c3fdb45242d7b87e1e5c4e25d1fa8129a16c94295ecc4e8ea2235c5f	-
ios/Runner.xcodeproj/project.xcworkspace/xcshareddata/IDEWorkspaceChecks.plist	1-8	Apple-Format	dfa0f9bb85b95ccba9c6811adadf8cb407fb5d52088e89db83ebc308ec448542	-
ios/Runner.xcodeproj/project.xcworkspace/xcshareddata/WorkspaceSettings.xcsettings	1-8	Apple-Format	11b247bc6796892d67c9a821d18604db4dd6a880981b34f38460b9866e6b247f	-
ios/Runner.xcodeproj/xcshareddata/xcschemes/Runner.xcscheme	1-101	XML	73a18e870e98531278056b7808023fe9a3f084c71f5b1aede0854b50e3d61667	-
ios/Runner.xcworkspace/contents.xcworkspacedata	1-10	XML	465e6de5660384eb6832e8078920ba6cd5305c445cb29a24a86a2fda4aa6b67e	-
ios/Runner/AppDelegate.swift	1-13	Swift-Parser	9418c676adebac7e3f04daa80a7db62066e77f9766c804fd3e5e264124a31f80	-
ios/Runner/Assets.xcassets/AppIcon.appiconset/Contents.json	1-122	JSON	3b1e214f466ffedff74baa5598ad5c4421130eea6bc8d57b8fe23435e8280ae4	-
ios/Runner/Assets.xcassets/LaunchImage.imageset/Contents.json	1-23	JSON	ccc7950fd5f5b82067c85f667940a9d59189151460761ece8098ca78daa19469	-
ios/Runner/Base.lproj/LaunchScreen.storyboard	1-37	XML	857e61203b3deafb05766d8fcda898b86a7cb6f3d5e385ecc9926c4d698215e9	-
ios/Runner/Base.lproj/Main.storyboard	1-26	XML	fd367b6c43006d61b730f674970dd48b9f662c8f2264e52ffc1558102a2c9f2d	-
ios/Runner/GeneratedPluginRegistrant.h	1-19	Textkontrolle	a5f88cc6415d2e639d2cb549348b84e02a7fdd0261603b0063abef6fa11f075a	-
ios/Runner/GeneratedPluginRegistrant.m	1-217	Textkontrolle	ebc6ddbed354bfb6766c03e2f3e68463270e6676aa11470aca83d00c51800776	-
ios/Runner/Info.plist	1-53	Apple-Format	bb9dab744100aa2660eb610d22033d3fe3727aa56fe6f6ece8e4cf76e059151d	-
ios/Runner/Runner-Bridging-Header.h	1-1	Textkontrolle	1a8d11d01d1cc92c650c9c9ed35299240052d4683a15a719a2315ef44185e074	-
ios/RunnerTests/RunnerTests.swift	1-12	Swift-Parser	5e8f4908dacea6f29b2a790e4d38bf5fded69096063f9a27a2f21584d62b30c0	-
lib/auth_gate.dart	1-189	Dart-Analyzer	e67cfa4a140f7fc6fecdfb67feac1ccccb5c375efede1480c545aa89eca24e23	-
lib/boot/engineering_notes.dart	1-1	Dart-Analyzer	48917d113c2f485e2da80ec08d5ce82bebe75fb27f5a7cdda533a3a77309892f	-
lib/config.dart	1-20	Dart-Analyzer	5543921804ca15c5787a8128a34d44fe467187224944c6d12c18850b2cfc30a6	-
lib/config/public_client_settings.dart	1-12	Dart-Analyzer	6916385c6556ae5e35207b72929fba84a3ccedeca7532978b6fb370277ddb011	-
lib/data/countries.dart	1-213	Dart-Analyzer	a08e6fcfeafcd2068083596449fefd17985bbaa9a210e080f467938fa86495f5	-
lib/firebase_options.dart	1-81	Dart-Analyzer	fc61b51211e33dc149d248b4806dc77968e54083c0c29bfa33fe25d8e765324b	-
lib/firebase_options_dev.dart	1-88	Dart-Analyzer	2db03e6ac9894d5828817dfd5652b299421a106a88874ee739643f07005bc228	-
lib/firebase_options_hauau_prod.dart	1-81	Dart-Analyzer	760bd6de1d7530d8412adf48e02132eadc204424df953ebf581017fa24a746ab	-
lib/helpers/fan_camera.dart	1-5	Dart-Analyzer	b71de37b9460063a3fcac14fe13e1b12827e6d48eb8379af00191d2d46b85091	-
lib/helpers/fan_camera_web.dart	1-154	Dart-Analyzer	da9eda888ea589303c998f7bc9bbbb157aed39f5ed7d0e00894385982df968cd	I2,I2
lib/helpers/web_audio_recorder.dart	1-2	Dart-Analyzer	ca23abbecf94cfea4057a0e3164446cd13ca4a9b040d3b9403aa67d160d7f90a	-
lib/helpers/web_audio_recorder_stub.dart	1-11	Dart-Analyzer	75289346ae73f92f80cb0e62b986faf75cb1737d62949059ad715f0ab4d86b52	-
lib/helpers/web_audio_recorder_web.dart	1-74	Dart-Analyzer	eda7eae1cdb9203c86b11fea6b534259dfaad59e36e34367119c26ed6390890d	-
lib/main.dart	1-1131	Dart-Analyzer	1bfd6dab5486be0045125ca6ffb1e83af7e8324b3e975c03de8feeb2b55a0c9d	-
lib/main_dev.dart	1-10	Dart-Analyzer	8a37264f053e90f5856ac20274380d59d271dc3d677154fe8852afa79e06862b	-
lib/main_prod.dart	1-8	Dart-Analyzer	94ed3ec115bc90cf36fb59d2cc18993dc62f169ddc1f0055f2adfc36553a1cdb	-
lib/models/avatar_data.dart	1-450	Dart-Analyzer	a43d9cf76fac3749bf9ad7028579c7922c2c266940a251c33a33bd4b52f33152	-
lib/models/earnings_model.dart	1-215	Dart-Analyzer	7fd31be6f3559d43e89fbdea04a08abd8ec37d3d3576e3f0d8938d8949f2523f	-
lib/models/hauau_legal_text.dart	1-151	Dart-Analyzer	7260c04c754ef625f6f2abfc2875c77bb5547b43f17c4e25be4f072f294beeec	-
lib/models/legal_page.dart	1-66	Dart-Analyzer	8585c8af111165e347b09ed4b90ad2860e2aa27c99af1da04db45cc2b6e567c5	-
lib/models/media_models.dart	1-414	Dart-Analyzer	73fe130d14b4b8579c66d10710702702fd2c06a55b485e9f2e085903d1c2a75a	-
lib/models/media_money.dart	1-96	Dart-Analyzer	2f3529b3fba24eeddba4661cdf7fc9410abbe517fe60333a993ecd19df403ca9	-
lib/models/moment.dart	1-89	Dart-Analyzer	776a5e3f8613e7169edb58d1f2a7cae09206345932cec6e23f151731dc8ee3eb	-
lib/models/playlist_media_links.dart	1-77	Dart-Analyzer	074d351a317acb55962767e8c64996fae2ca8273f429226a7af384e75e992740	-
lib/models/playlist_models.dart	1-298	Dart-Analyzer	109c5a6b33ddfba29179e12146d00521e3142269a6a8afa8729ce9be5dae528d	-
lib/models/profile_media.dart	1-225	Dart-Analyzer	ad19e4a57cbda42941767a3b85e1192eb3818accd470e102ce655b66a39fce2c	-
lib/models/shared_moment.dart	1-36	Dart-Analyzer	1f6f94e13b76ba971e4eedb978eb62362d10f62584bbbc9a37c9164c4cae7f2e	-
lib/models/transaction_model.dart	1-412	Dart-Analyzer	a66dd7d7fff960d081857051889a3f0eef04bdda281f8e701a86393a972d2c15	-
lib/models/user_profile.dart	1-293	Dart-Analyzer	384303a385b9380d8dfa9ec1c634fd15d6a5b9eb79b93b81acd69e503fd8d840	-
lib/screens/auth_screen.dart	1-1574	Dart-Analyzer	bb93111ea76876e6098832a15cf079ff483f99b82da7817e772fe3156bdc5cbf	-
lib/screens/avatar_access_management.dart	1-954	Dart-Analyzer	b1e4c8b6850cfd7afb4b899844ff8c199ffe832111d1bb9c9013c166c40fb7f0	-
lib/screens/avatar_bundle_editor.dart	1-723	Dart-Analyzer	4c2b90a0b01aed543a706dfb90ebcc2bea7d2ec10015784ddae026b9b3ac1d8b	-
lib/screens/avatar_chat_screen.dart	1-5973	Dart-Analyzer	b83334db303278c24308ac3a034354b613cca596e98426013f76e0fc1f752309	W258,W259,W260,W321,W3615,W4419,W4452,W4471,W4481,W4501,W4544,W4563,W4573,W4604,W5076,W5888,I103,I130,I260,I606,I623,I633,I638,I736,I853,I1026,I1476,I2512,I2638,I4168,I5155,I5179,I5226,I5229,I5668,I5668,I5879
lib/screens/avatar_creation_screen.dart	1-251	Dart-Analyzer	d597d30e79d35bb3d5076108d171e10ef3c4fc5ff107eeda47d982f76e5c8388	-
lib/screens/avatar_details_screen.dart	1-10738	Dart-Analyzer	cf8ea7e1c15288a32fd5801e6d2fae5f5eb2dde6116cbf4b3ca91afb5e6d6d1f	I1905,I1976,I4618,I6040,I6825,I6845,I6945,I6965,I7065,I7085,I7911,I8058,I9457,I9466,I9467,I9559,I9740,I9771,I9870,I9876,I10175
lib/screens/avatar_editor_screen.dart	1-227	Dart-Analyzer	ff22a0ec3402a1352596276b1de1600d481ea689d070b766a920dfac10462b27	-
lib/screens/avatar_list_screen.dart	1-1829	Dart-Analyzer	f1b57e94356ea7dd0c3645839f2902a358710452dff8f63e04f12aa865808a3f	-
lib/screens/avatar_media_setup_screen.dart	1-362	Dart-Analyzer	31a5160e3de2d8fdfba485a9931c233940f73fd91aafb412a7b9d7a4b3862f92	-
lib/screens/avatar_review_facts_screen.dart	1-450	Dart-Analyzer	d7fcccaeafa96d7c5f7b42ae70040e76004d0e37c7caa59768f936973f91b6db	-
lib/screens/avatar_upload_memories_screen.dart	1-776	Dart-Analyzer	a659074af26f57a5239e19435f4404d4f0ba4831fd5d2d5ea5b511189622455d	-
lib/screens/bol_screen.dart	1-176	Dart-Analyzer	53cfdb5fe5640df46437e42898de75c161096fb9baaefffeff55c223aeaee51c	-
lib/screens/circle_comments.dart	1-412	Dart-Analyzer	675c28bf508218fc5286c636949608e2c55bfb16dbd4d92807178e624baba875	-
lib/screens/circle_editor.dart	1-460	Dart-Analyzer	8185ab96d75f1fc342c85501238d0b85f2acd07d156f17b4f79d9aa9ce870f2e	-
lib/screens/circle_post_screen.dart	1-586	Dart-Analyzer	44e2940c763103b71ccb4e416ba940543a3cef9f73765945231804275882f12d	I132,I232,I241,I246,I252,I279,I293,I299,I312,I346,I476,I545
lib/screens/circles_screen.dart	1-433	Dart-Analyzer	ce500d013e2de5225e4af83e5166c5dc7811c0c518b6219507e323198582be98	I154
lib/screens/credits_shop_screen.dart	1-986	Dart-Analyzer	5a2e5d7e9a480a5c34787feeadf6ddd8de4aa85ad3f6dd3bfa2c9c196c75e0e8	-
lib/screens/credits_usage_screen.dart	1-274	Dart-Analyzer	5d3e79ad4db3ef4fdb0eaf036b6ff4b9fecc81008685d3c38c8e4cabfc467aba	I216
lib/screens/debug_auth_screen.dart	1-257	Dart-Analyzer	c3cb5d6f189ba1ab10ba74217c8bf9780d9fbdcf8f696e24393b29291809e15a	-
lib/screens/deferred_avatar_chat.dart	1-213	Dart-Analyzer	98868658a7d4b6620760b960d4c8bbf1cceebe8ae8b3d74309a23b704b099651	-
lib/screens/deferred_fan_videos.dart	1-33	Dart-Analyzer	661eaff8e40f952597a11e3cd7da124250ecab9bedba4df2f232e61bdd1e32aa	-
lib/screens/explore_avatar_card.dart	1-745	Dart-Analyzer	203598ae9c980840c67bf5690023c7d187cad26f46a23ab06b25f7e8c0087934	I268,I488,I497,I508,I510
lib/screens/explore_screen.dart	1-3836	Dart-Analyzer	a013586dd80600dc8a9d13af1063fc1ceb5c560ea291e73ff5286c86b12eb9fc	I161,I946,I1164,I1295,I1336,I1337,I1338,I1699,I1820,I2012,I2569,I2870,I3027,I3146,I3154,I3307,I3556,I3615,I3651
lib/screens/fan_videos_screen.dart	1-936	Dart-Analyzer	63d853cffbdadbdf33698861aae17496fe7a8ec5e9da9746e8e6017b00886b3c	I78,I83,I117,I176,I185,I245,I271,I282,I370,I493,I531,I554,I566,I614,I616,I620,I621,I637,I704,I863
lib/screens/favorites_screen.dart	1-2249	Dart-Analyzer	c8a83e72da73743324b643256e2cb893be61f40618b0ddcc4af3d9ccb18ff10f	I329,I330,I2147
lib/screens/firebase_test_screen.dart	1-224	Dart-Analyzer	f022742014f4f5aa20a873ed6dbdd168506307edf7a3654b0256d52af641c5b5	-
lib/screens/ghost_labels_screen.dart	1-793	Dart-Analyzer	76cf901fdcc0b2252ddc6b5c460e28b92380a0c84750aaa19993bdb232efd32d	I166,I239,I253
lib/screens/hero_chat_screen.dart	1-814	Dart-Analyzer	208f81c7f5a34958cd913653d1d7125c0b84a0c8a63b3284630ac50a01f6f5ab	-
lib/screens/home_navigation_screen.dart	1-1519	Dart-Analyzer	502a862fa9ebfe902aa9d371a6ded0e44c3a9964da842cb7cb4bde48fda53e4c	I859
lib/screens/language_screen.dart	1-525	Dart-Analyzer	c03d522177ca9662cdc937510a157b0bccf52adcb186b78f4e986984ea25d344	-
lib/screens/legal_page_screen.dart	1-401	Dart-Analyzer	f0fabf2e5e01c1c3301615b30fc987c41e9bb82137fdde4359616bcb4ff28e6f	W27,I28,I29
lib/screens/main_navigation_screen.dart	1-42	Dart-Analyzer	93d511258df548f234809facb710b64f31567a858b56ee057400c2d613416df0	-
lib/screens/media_gallery_screen.dart	1-7656	Dart-Analyzer	7424222664da4aebf37b55ebc29f04eb8d9991f4e0cc011777489ab57411acad	I23,I2297,I3298,I3590,I4263,I5673,I6447,I6499
lib/screens/moments_screen.dart	1-1031	Dart-Analyzer	afc7167435a0d154246ec45222048a9e75b6d36dee4ace73ec1b74e0e1ccd52b	I146,I323
lib/screens/payment_methods_screen.dart	1-895	Dart-Analyzer	4a6f0ff42bbb567e95a062ac2f71ff0b394bd95d68f52305045a4f2ec4c065a4	-
lib/screens/payment_overview_screen.dart	1-490	Dart-Analyzer	43dd53ca622d20553e3bd75e98983e92a3ab813c91282e4cf98dedd643046a49	-
lib/screens/playlist_list_screen.dart	1-1649	Dart-Analyzer	115e24c786e59f6baafeec5ebbf1b39e7881181d09bce85427eb8aa4a29d58f4	-
lib/screens/playlist_media_assets_screen.dart	1-689	Dart-Analyzer	8bc1ec7690a6109d3c6bb374e9b8ec2da90984846eef86fde85c9bf1c1c4afd6	I134,I649
lib/screens/playlist_scheduler_screen.dart	1-2216	Dart-Analyzer	98a0f99e633538d58f19895ce22faa26f42a9c67d0f644ee0f0dba24f1e1165b	I772
lib/screens/playlist_timeline_screen.dart	1-2772	Dart-Analyzer	0d58eab408f6306cd328f9dcb0205f4d43b3998bbfb188b3d7fa947e07bda5d3	W36,W2428,W2481,W2532,W2641,I104
lib/screens/private_avatar_screen.dart	1-2622	Dart-Analyzer	2543d7a8ddaf64a7cfe7dea5509ab8acdf60484765bbcea9b3414b1aa39e0a0f	I37,I71,I113,I841,I1545,I1572,I1595,I1688,I2244,I2515
lib/screens/public_avatar_entry_screen.dart	1-98	Dart-Analyzer	b89e404445b39db630cf22a3e4d32bca3b8d21aa004bb8e40e49208c462879da	-
lib/screens/seller_sales_screen.dart	1-403	Dart-Analyzer	8dd8738da8e52bea116fe94fdfc805570f40c2c5241405a63d3123e2170af1a0	-
lib/screens/sonic_video_page.dart	1-118	Dart-Analyzer	763b2487856b411ba093ed4d7e83a3a915843ddf89e86f1e8cdcceeeafb35f25	-
lib/screens/sunriza_content_screen.dart	1-403	Dart-Analyzer	041ddb478b293db17d83bb1e4c145e323f61640c4b2b1697089625395be3c491	-
lib/screens/transactions_screen.dart	1-894	Dart-Analyzer	631852b17a8689dda8208d5c0281d05ff4a483e3b85cba91cb362f9c6db98b72	W795,W803,W839
lib/screens/user_profile_public_screen.dart	1-92	Dart-Analyzer	608df36a09bc2400c47cbea8ca950630bf56af0c6b1a93b8253bd25a15e80075	-
lib/screens/user_profile_screen.dart	1-1624	Dart-Analyzer	0504449396c01a0f652aef6f1d3fb2209e21ffcec4b8908c69a0e2cabbb3fc87	-
lib/screens/welcome_screen.dart	1-322	Dart-Analyzer	f4b53764a5af0bd1a3ec06cb25773ad55923bebd49afb850af81962bb93f2382	-
lib/services/account_profile_documents.dart	1-208	Dart-Analyzer	3a1665a03eb61bf45f6e1963eed8fb682203adb889405b507a51c0a26dcf9166	-
lib/services/admin_navigation.dart	1-87	Dart-Analyzer	d282f0000895a0980dc9e2c8e6a45c2bd133c319e56e92cc7fd1cf15dc8021a2	-
lib/services/audio_cover_draft.dart	1-128	Dart-Analyzer	9dbbff051400536ebbf2df47d94bf1adde4f357345f81ebecdda222bcb489cae	-
lib/services/audio_cover_service.dart	1-182	Dart-Analyzer	d218210a762f30ba00fbd6d75bba4c0e7fbe61372028a334e2465d92a75a787b	-
lib/services/audio_player_service.dart	1-32	Dart-Analyzer	e5a7a7001ca009ac994c8815dce27d2f1884cb6ce557dbfce37975b8ed186ec1	-
lib/services/auth_service.dart	1-396	Dart-Analyzer	735f7b07e0952ba2012001ef5150de1645849bc149c76e6395e04a80b8cc2490	-
lib/services/avatar_bundle_service.dart	1-169	Dart-Analyzer	a422e975d7cd93d4ddc3444120a759829ae05fad7def07b6c7d4f5d762a10e62	-
lib/services/avatar_chat_turn.dart	1-174	Dart-Analyzer	fc87408cac599f27dc7a9525a8e240c5c6abef516eca6240ca107eb68fd3051f	-
lib/services/avatar_comment_page.dart	1-385	Dart-Analyzer	40e8184cb78f4661088edafac56a95d711f62020040a908f5509c5fdf9634b0d	-
lib/services/avatar_guide_draft.dart	1-146	Dart-Analyzer	eb71be1dc3fd964e23cb47c7b7c9f9aafa04930e4279707b7663c9f6a0255fd5	-
lib/services/avatar_info_draft.dart	1-111	Dart-Analyzer	77f1d500a8846d794a145782228ff5edb57cb9a5d877a69aafd18b6d8c15c829	-
lib/services/avatar_section_session.dart	1-458	Dart-Analyzer	d0603362e00fcf581d9f160a8c359e27addd8be7d183bd55e5f1b48a0568ac2c	-
lib/services/avatar_service.dart	1-977	Dart-Analyzer	1e6502c90b17e02cc620d0f021d4cabacf1dfff6ec88590b7eadd56fa47a170a	I593
lib/services/avatar_social_accounts.dart	1-55	Dart-Analyzer	004e72191745359f6091477b93e64522ee81db7c765f990202744e554434ba2b	-
lib/services/avatar_training_service.dart	1-162	Dart-Analyzer	212f306c6e36ad01778084eb6499c00c5eaf058699711d2cc3f1ed73c0825ca7	-
lib/services/bithuman_service.dart	1-72	Dart-Analyzer	3bd7cf626a801e74d3d05afe87e2bcee8a583e48b577e7a4fab11134ba4651a2	-
lib/services/chat_capabilities.dart	1-5	Dart-Analyzer	e482c1f1fd637941d43baf50a6813c0ca8de9cdd82153c7659c757b2f5327293	-
lib/services/circle_service.dart	1-140	Dart-Analyzer	e764edaca23e948883b14790c606045d6057cbe72b2af2744bd23881c9fa8da0	I37,I50
lib/services/cloud_vision_service.dart	1-430	Dart-Analyzer	a6a3b187d569e292767c072b8687571246d8defb1652fdc6d4ea6570bc6aca03	-
lib/services/comment_names.dart	1-48	Dart-Analyzer	e11c8ff1e68efa3d181a236d1fc8cd219260f5f11721239399cdb31f400bddb0	-
lib/services/comment_writes.dart	1-132	Dart-Analyzer	da99317b8ef5118630d9d3b66f805fc64ff77cfe4f97fa8e9df94233c92508a6	-
lib/services/credits_service.dart	1-89	Dart-Analyzer	8a2a0628093c5e330cf503ebbd16f1461354a8e6b3569cfc50d78027d049db96	-
lib/services/doc_thumb_service.dart	1-167	Dart-Analyzer	ac71f0bd47cbca0c1f4c71cd622032f986ef246de1d334f56ff6f6dc59daa44e	-
lib/services/dynamics_service_modal.dart	1-91	Dart-Analyzer	bdaf012562b32dc11d6ec226968fa658cedb174476c2488deba3867f5a5b94cc	I13
lib/services/elevenlabs_service.dart	1-54	Dart-Analyzer	093c2af6189d20367aa3cba24c90d50b0ffd6fc929483836649a51a33b69cd73	-
lib/services/entry_heart_writes.dart	1-47	Dart-Analyzer	d1e136a9c45482df3b2459585698a183423c36c5643e4d941cccdbe9bd509f95	-
lib/services/env_service.dart	1-121	Dart-Analyzer	ce03f4f65e38b9ae929f3381dfc7ceeb926fa07e5eb287f227694cfea289656c	-
lib/services/fact_review_service.dart	1-139	Dart-Analyzer	987e7b09b1fb119a8d6795c949e17dbbbb058690820bb8327e253d43eac3cb9c	-
lib/services/fan_video_service.dart	1-88	Dart-Analyzer	a7f43befdc8012c342e93db0e98c3ec61ed1a03206cd095988fa33ad6537b1e9	I58
lib/services/favorite_access_window.dart	1-132	Dart-Analyzer	929cde8abb10213b459f845f355da4bce683d8e46f6ce2e4651d8287bf4bed67	-
lib/services/feed_count_window.dart	1-345	Dart-Analyzer	a3cdc1c53d88c7b16934de7f4b76f0a0f0042990d9a77601d56a26a24dd8ee79	-
lib/services/feed_hero_lookahead.dart	1-172	Dart-Analyzer	2df0e3b6b748f446802df0d60a9993d27b4c416103c68830a488f4af9ebe2aba	-
lib/services/firebase_diagnostics.dart	1-55	Dart-Analyzer	07d718383862ed904a2f26f2127d20a76acee8ea83b67cad178f637bf454a818	-
lib/services/firebase_http_headers.dart	1-8	Dart-Analyzer	ca8ea42f8fd953e1fe088b5af7240a2416fd8b479ebdf87dc120644e558ae151	I6
lib/services/firebase_storage_service.dart	1-770	Dart-Analyzer	5652c248dad6bab2a74e5d9fd9015920a9257dddea6d510cabf488202d1f6338	-
lib/services/gallery_media_upload.dart	1-195	Dart-Analyzer	17483fdb90f9cd3edf41246efb52f8c621d395f79dd7fa30a92c9013ce2c470b	-
lib/services/gallery_session_cache.dart	1-220	Dart-Analyzer	3e6df08f167203c6be7fa215ee57df8857b7eaeb74d3aaa089e78397d67dbb73	-
lib/services/gallery_upload_recovery.dart	1-689	Dart-Analyzer	e8348fe81c5556566d983ef2cd8feca16ba71f317fbb23caccd61ee86a967810	-
lib/services/geo_service.dart	1-95	Dart-Analyzer	760e0e16bf1a32be789b22142fd69b9238516652f5084a81d9d0a9f72b3caf96	-
lib/services/ghost_avatar_share.dart	1-66	Dart-Analyzer	bcf1877ae51e74365fa6d79fff3ef41ffaacc3f53a8561ca2492b53fd3bd68d3	-
lib/services/ghost_credit_service.dart	1-29	Dart-Analyzer	0d743428c7d99aa54e66c375dc4566436c3a5e7b3781c7da8af5f841ccafba4c	-
lib/services/ghost_share_device.dart	1-12	Dart-Analyzer	618282f1770d633966a98c45fa3e654c3e8b16e128ea22fcef327598ff144fb6	-
lib/services/gravity_chat_ad.dart	1-83	Dart-Analyzer	a9489e641e1adb91caae0a0b07e35afff846409dc9ec6cad900cd8962c94b2f2	-
lib/services/hero_media_preference.dart	1-49	Dart-Analyzer	062c5f7058de77ef5b6f83302863536f5ab3004a4fda64ec039483e1a97f9562	-
lib/services/language_service.dart	1-211	Dart-Analyzer	233069da3a40ccf11ddfbbd2bb5a443adb83866ab8611b56091652e19865ace8	-
lib/services/legal_service.dart	1-134	Dart-Analyzer	bb80412f210bce00f55d945bc7f856ec3b97ffce1cc899d8bff17d21a642074c	-
lib/services/lipsync/file_based_strategy.dart	1-51	Dart-Analyzer	ae59371f974e0d7ca40704dc070680b2323d02cdc95034ebcefe1abd7a43117d	-
lib/services/lipsync/lipsync_factory.dart	1-25	Dart-Analyzer	f1a0f76c851a82667369c262ddea46dd70d185f4af6ad929ccb2cb48e5ffdf2a	-
lib/services/lipsync/lipsync_strategy.dart	1-35	Dart-Analyzer	a82aadf094103dd8c3149acfd5dd960ac00104e90f31b7e96bf0555b9ba2992e	-
lib/services/lipsync/streaming_strategy.dart	1-500	Dart-Analyzer	ed8c6edaef50891fd380f93c5b95bf8f76eb683c279bb9cbfa87b441240ab611	W16,W45,W48,W85
lib/services/livekit_service.dart	1-317	Dart-Analyzer	d003a0c70f35973ced436286a774caa9e924f7877d64fdb9f2f63df0f8c04174	-
lib/services/localization_service.dart	1-115	Dart-Analyzer	358e936c1c782028f84f1e293c0e5a5e67cede6ec60868931a1622378adbc165	-
lib/services/media_checkout_return.dart	1-206	Dart-Analyzer	a7b93809a1026142f8d1c63570e01b6d7b782232079e3d69b18482e83f8cbeff	-
lib/services/media_purchase_service.dart	1-1022	Dart-Analyzer	6a3b50c2e3a073cc4861086c38af2b37eab188246716e30297cb5c7914236dec	-
lib/services/media_revision.dart	1-60	Dart-Analyzer	6480d6623c87d02d39b94dbde5dfcbf13780beef354435fb5a9d2489cc1d6462	-
lib/services/media_rights.dart	1-234	Dart-Analyzer	44b97ac59385f295eae8296685534a6e3f771097fac232b497dca63b52637eda	-
lib/services/media_service.dart	1-479	Dart-Analyzer	6e46f919d598c883237dbd90b54063faa9c61ea09c20a4019319e14d6fbd6791	I216
lib/services/media_upload_service.dart	1-379	Dart-Analyzer	8056814f70c8a024ae599881b18ca49d19fd27c67d9b3e01093da610fdb2247e	-
lib/services/member_home_owner_pages.dart	1-426	Dart-Analyzer	53c0d14fd6a84589a79c12b1f19cfd48b7755c0eef0e2a5e24e07ee54c6ad48a	-
lib/services/moment_page_enrichment.dart	1-52	Dart-Analyzer	6176f6db52f6f01adf8e97153d1d5dd168865b631f5a7bfd45f332b04b431b87	-
lib/services/moments_service.dart	1-433	Dart-Analyzer	8e5a758573804972f69e495e5e497cb4b243c2fe253fb8ad36c9ad426268c8c3	-
lib/services/owner_avatar_pager.dart	1-814	Dart-Analyzer	0703cb53ff14721291f363ce84a037c41b76fee804a11e32ca4ee6da0c7fd829	-
lib/services/owner_list_projection.dart	1-213	Dart-Analyzer	07dcb44a5dfe0d43144d7ff7e3c49ceed657df4da6f3626fd35a54d9da2bfca3	-
lib/services/owner_start_session.dart	1-599	Dart-Analyzer	a2c2ed5281a44c292c7245793a77aa1eadba74dae00a1a0c5700d22793653955	-
lib/services/owner_storage.dart	1-50	Dart-Analyzer	115cd11ba94373fa149e3204dad90c87219c313ffed9c44d6f7224d8da0202f6	-
lib/services/playlist_cover_draft.dart	1-58	Dart-Analyzer	3eceb27327d7bd9a3b6c047fa0ac780fb34d38c8d81238f0ce9a77890f05eedf	-
lib/services/playlist_service.dart	1-1044	Dart-Analyzer	ca387f7f3f58e8af97d463c1443d604474a7d860ea364e563d0c057345f33502	-
lib/services/prepared_content.dart	1-28	Dart-Analyzer	cabfa3e7afb5ab5a882c14a8bfa11ea0af1402e415d1be9f4d23a07c60ba5b9f	-
lib/services/private_favorite_access.dart	1-528	Dart-Analyzer	097860044c0e425abe91ed613fbd4886fb4680f305cfe651e27e67a03d89fe10	I331,I437
lib/services/profile_media_update.dart	1-295	Dart-Analyzer	79da4f238179aba0b368c84286f996cf19135cac86ebbf88474a6e89288c73d1	-
lib/services/profile_video_export.dart	1-148	Dart-Analyzer	dbf6902068ae279657c30805b4f683747ac952eb9620124a88ecb9b1b73766fc	I126
lib/services/public_avatar_service.dart	1-1072	Dart-Analyzer	972c807953d87c9940e6f84822f377b410104b0a0b49960fbd0049d99c61efa2	-
lib/services/shared_moments_service.dart	1-65	Dart-Analyzer	34cbc91d0c57c4c4c3ac214a85d97ff081c802624f4c0d0d59a92c2735872076	-
lib/services/stt_service.dart	1-49	Dart-Analyzer	e65e98af9025f0421cba389ce4e7d5e40e705e70bfc7bffee4e7bfccff0cb775	-
lib/services/timeline_cart.dart	1-196	Dart-Analyzer	8f7e3f244acce88359fa410acb7e1c0699d528140d223581ed4809b6e6280dc9	I177
lib/services/user_service.dart	1-305	Dart-Analyzer	1a5c8e11765f4eac77881d26a63c56f2c640c4ff0e2d1da18ead3235c3684991	-
lib/services/video_stream_service.dart	1-223	Dart-Analyzer	4cff79458bb39622c450ff9683e15c053122c01fef1f93d5d280e83463e349d5	-
lib/services/video_trim_service.dart	1-832	Dart-Analyzer	473fac266fd396f43042b4b037067917339eb89c1f5c0a6f92a0afbb78bd0537	-
lib/theme/app_layout.dart	1-31	Dart-Analyzer	c75e4e087cd0150e36899e94bca96c23a4a2e681d6c677ea68fd67d717756c99	-
lib/theme/app_theme.dart	1-116	Dart-Analyzer	6b725c4ef7d14f2fce01d9bbd3d1350249a3b5b762775f7e43160a6a31d01059	-
lib/utils/playlist_time_utils.dart	1-60	Dart-Analyzer	b20661bd157316f9a7f32fa968ae4a3b6d0e75a4678580e1c240d5e7166fad57	-
lib/web/avatar_start_slot_web.dart	1-50	Dart-Analyzer	f4780f6d55f627234ed981cea870d32a83ce3e5c327881854e4cb83fcb674779	-
lib/web/avatar_toolbar_web.dart	1-128	Dart-Analyzer	9330698dcbd228396a74fae3ae8b006232b25b5fb631f802c0d937365d072bd8	-
lib/web/gallery_preview_store_stub.dart	1-3	Dart-Analyzer	c4a6dcaec4272cd40025b3c5a05caf2d799aa85098a6120a76d35c4f85175c10	-
lib/web/gallery_preview_store_web.dart	1-84	Dart-Analyzer	d2612d327013801667e06cb5ad082971cd507b81d383fa883cd2353c055eab03	-
lib/web/ghost_share_device_web.dart	1-38	Dart-Analyzer	05da65f92de350c5deae4657997db0e03f3869ca0c074b3cd2b8a38e81206f7e	-
lib/web/guest_reload_video_web.dart	1-853	Dart-Analyzer	6eba737973153156b1a20f990391a356a4493409cffb780abd4b988016e800d4	-
lib/web/landing_video_web.dart	1-91	Dart-Analyzer	cb7f3bc88867676cbb0ffd26e5fe60d4909d076512a41b1037414b065e4d81d5	-
lib/web/list_video_frame_web.dart	1-77	Dart-Analyzer	eaac76613f4f7a8313d53c5c5d0b1767ce89554cd6f07c921a5cc57f66117412	-
lib/web/poster_request_web.dart	1-27	Dart-Analyzer	2eb64ed132c2d646b862198944129b7543b5a9257deabffb3603ebe36c7b3ee2	-
lib/web/private_gallery_surface_web.dart	1-683	Dart-Analyzer	4e4c8a8e1b78d9073283e10372f5c38c93fc5512b9a1579b620ad529c07048b3	-
lib/web/profile_clip_surface_web.dart	1-188	Dart-Analyzer	7c453b3897b9b21486b4d878c929afe9bb98c9bdd97f3d86bbf03c1b0648ef6a	-
lib/web/profile_clip_timeline_web.dart	1-138	Dart-Analyzer	ce9aee7c2bc04bfd7d88c95a3ec451d808768d061abbdb1fb21721a46a927367	I2,I2
lib/web/profile_image_scroll_region_web.dart	1-60	Dart-Analyzer	dfee5e6e92b10123571b5b18ba706ba414a1aaa67a4aa32b75aa22284f5ac368	-
lib/web/web_helpers.dart	1-3	Dart-Analyzer	b331b238c760823a1bea7f19f07147a21638aa5d522e66655118d0d79d52ce2b	-
lib/web/web_helpers_stub.dart	1-636	Dart-Analyzer	3737d9fa5b7e1145b1946fd8c993971ae1917f89dd00e9bef960bfcdf7239d7c	-
lib/web/web_helpers_web.dart	1-2549	Dart-Analyzer	ec1e7f501a6c0467874ac212c1d7ad55fd89a5e8f704b6f05a6702ea443f5a98	I22,I22,I91,I251,I720,I737,I742
lib/widgets/account_session_view.dart	1-124	Dart-Analyzer	e80469c0124ce462a2e0fca4e8d809716a3d7083ff3d658c2efc34142e1b76f5	-
lib/widgets/app_drawer.dart	1-430	Dart-Analyzer	3824635734f3c06f797743fdf6a378bd27a6e6ebb2d7633fd30b6a18cb001066	-
lib/widgets/avatar_bookmark.dart	1-232	Dart-Analyzer	a613687fad528f6a9c1e318615762d439b9151a071846171d7a048e251ed72f4	-
lib/widgets/avatar_bottom_nav_bar.dart	1-154	Dart-Analyzer	dee9c3b08b4e750127379417bf1e5044e0177ac857007550d0c53910b5498511	-
lib/widgets/avatar_community.dart	1-1501	Dart-Analyzer	a017ff4e790d600ef3f1b477c66119480bef035d7b798a6ab01145cdeeab4de5	-
lib/widgets/avatar_directory_search.dart	1-207	Dart-Analyzer	b83dd2a03a70ccadf0793c4905c81ea4fe99071dcd217b2bb313656c2653c57b	I47
lib/widgets/avatar_fanclub.dart	1-140	Dart-Analyzer	41fc54ba52c36bad29787dcb8c6338ba6b2355008a8a09a4d1ea73564513131a	-
lib/widgets/avatar_feed_profiles.dart	1-56	Dart-Analyzer	81d2883b8c5200ef5d29010ca159ee8826517159b8d35a4228389362e92cebf5	-
lib/widgets/avatar_feed_toolbar.dart	1-82	Dart-Analyzer	31a4f6dd097ee4d0e6a51616985cb9a7f4ed133e125f57815f9e6fc850bcad61	-
lib/widgets/avatar_list_portraits.dart	1-43	Dart-Analyzer	7097fce0f080cb533aa152a64b8308049bed5209f1708cb079840eed3ec672db	-
lib/widgets/avatar_nav_bar.dart	1-134	Dart-Analyzer	c6f29586966fc181b530f2c0614efde8c7fcac485f7ac5fd2190456dc6dd7bc4	-
lib/widgets/avatar_overlay.dart	1-97	Dart-Analyzer	b59f61f420769c97384d6be63f6257ed596946d78592cb6f18aebcffce4d93ec	W62
lib/widgets/avatar_profile_fields.dart	1-238	Dart-Analyzer	b23af0d606c6a34b0a950bd1d9b01824a2b6649fa0e134ae667fb608832f53ba	-
lib/widgets/avatar_social/avatar_social_menu.dart	1-318	Dart-Analyzer	06adbcd3a61f57f0d557f73b6505ab13651954fda1c12d6f31f7fee7cf20de57	W168,W201,W211
lib/widgets/avatar_social/instagram.dart	1-123	Dart-Analyzer	608cd1477bc33d5c9de54b8d01d2ff74cb9bb70dd6b7e473d863b4523d9ec08a	W32,W71,W71
lib/widgets/avatar_social/instagram_post_grid.dart	1-190	Dart-Analyzer	9ef683360de7f35c72a69634019cc5150d5ff2c371279eb1be98f51e307a710f	-
lib/widgets/avatar_social/linkedin.dart	1-173	Dart-Analyzer	5761d81280289f61ef36e03c6714abf30dddf1d40aeafddc55fb403bb0c29356	W61,I81,I106,I106
lib/widgets/avatar_social/social_dialog.dart	1-88	Dart-Analyzer	5f9f9df9da8391722a3b0379161ba8e6176dd40f1319e2cbc41a308f17401356	-
lib/widgets/avatar_social/social_feed_overlay.dart	1-26	Dart-Analyzer	da385c3922dc3b3999f2260940cb0843ac29cbda8cd7eca2d263ec8edc00bb7e	-
lib/widgets/avatar_social/social_overlay_frame.dart	1-55	Dart-Analyzer	69ea30ef9f61fadc4507e4535dd9567d3d5e57161f3dc75a3a1fba0e18ab127c	-
lib/widgets/avatar_social/tiktok.dart	1-326	Dart-Analyzer	6f35b6828ff6df5b798dfdde87e4b22d03f99e081ff55b5f8939ef6eba45a3c3	W107,W122,W162
lib/widgets/avatar_social/tiktok_post_grid.dart	1-96	Dart-Analyzer	126f61910fd76e2a7c4dda9ec1d977e0a3de8047d964597a8519aaf82a7aeb81	-
lib/widgets/avatar_social/x.dart	1-118	Dart-Analyzer	7e7bc705bbfb77b3a149f41041ba7e3a853b38b0e31b467b9c684c1b0b9f126c	I87
lib/widgets/avatar_timeline_player.dart	1-302	Dart-Analyzer	37babc67a3c9704606ebea2f81f9ab2c37515666fa791dc724851de27b747226	-
lib/widgets/avatar_toolbar.dart	1-153	Dart-Analyzer	ee43b541db4343f924bf5352c77040b8153bb93b40fb0848d23484d962383c20	-
lib/widgets/campaign_entry.dart	1-376	Dart-Analyzer	621be570e8f28fb478d4db3f2608519e28a89cd7387623c17bf7c9416d9978c7	-
lib/widgets/chat_ad_banner.dart	1-287	Dart-Analyzer	e8476455f969cab4fce8b5f508908ea745c8bddd6d79c37a99aadc06c99cf8a2	-
lib/widgets/chat_bubbles/avatar_message_bubble.dart	1-166	Dart-Analyzer	3e9f896c48d190449ef61c14ec72e637e2b84c97c5836256ef2c0853cef13dd5	-
lib/widgets/chat_bubbles/user_message_bubble.dart	1-170	Dart-Analyzer	9a4a986f514d3e6cbbcd527bd418ead80c4f62b8590664497a4ba1f9ef7432a3	-
lib/widgets/chat_hero_video.dart	1-493	Dart-Analyzer	079df18e16a5010f03cd8e5c02e768470ad9f673ac29d248dc17f592c2ff6344	I19
lib/widgets/circle_ad_booking.dart	1-194	Dart-Analyzer	ebc4c32672831f734e9e74bfbbb5e7b465acad75d072268a09f0ce5a9a39d5c0	-
lib/widgets/circle_cover_image.dart	1-9	Dart-Analyzer	552284b9e7ec87c4d7ac5469a441f7e5c41e589e652936c8c89ba21744d1b365	-
lib/widgets/community_surface_native.dart	1-71	Dart-Analyzer	58bf93cddf06460ea4aa9d90d731a58fa0545af8c265783efc912bab1be86f13	-
lib/widgets/community_surface_web.dart	1-524	Dart-Analyzer	0b310b9e849a9d079cce01741c4201887efbdc223b66237ab6887f7d904ae1ed	I304,I322,I330,I392
lib/widgets/confirmed_account_profile.dart	1-35	Dart-Analyzer	efa169cf1f7bf5d0166b36ee19c70d0713e2d6b64bd5f2193603beda6fd482ea	-
lib/widgets/custom_currency_select.dart	1-54	Dart-Analyzer	e1ca81e610808ed05b0b57c216fe1994371e4fb5680648d182dcf56691a87644	-
lib/widgets/custom_date_field.dart	1-169	Dart-Analyzer	75f92c012594d0839025f8d6f0031dc82ec8e532b35d2ccf264638c0135dd4e9	-
lib/widgets/custom_dropdown.dart	1-78	Dart-Analyzer	81b4d60dcbc6c65ccd873a0ce07ceb91fd1b63e9ccfcc05a4a9c1e5a978ba81e	-
lib/widgets/custom_price_field.dart	1-133	Dart-Analyzer	ac68086dc4e6d0fceff203da6ac80450433151354d96a5440af3fe55fb036eea	-
lib/widgets/custom_text_field.dart	1-327	Dart-Analyzer	209796e57a46b78899ce60a037e2809eb1928dfdc1e851ef2821f871810915db	-
lib/widgets/deferred_route.dart	1-101	Dart-Analyzer	f5625aaa8d3888f73a9277426def381894c6138ad430bbe9b9253b07d53abd66	I79
lib/widgets/expansion_tiles/dynamics_expansion_tile.dart	1-488	Dart-Analyzer	5317142d7ad74faa65ecc00c3ab45a1738c83a1573c9019e9fb717dc3c050b3b	-
lib/widgets/expansion_tiles/dynamics_item_tile.dart	1-779	Dart-Analyzer	402fe6c4b822eac71572e510da2d9847bd44d835d76b1b89347d1b1d979cdb6e	-
lib/widgets/expansion_tiles/expansion_tile_base.dart	1-59	Dart-Analyzer	4cf03d1de6f59a1a7878781bf9e471054739f87f615d9f22f0e92ac5fbed12d5	-
lib/widgets/expansion_tiles/greeting_text_expansion_tile.dart	1-105	Dart-Analyzer	0cc55737028fde8bc58f9f8f9b0aa63647d0fe78b370144fcc8c94857289b90d	-
lib/widgets/expansion_tiles/live_avatar_tile.dart	1-320	Dart-Analyzer	d78e5d29191155e73f11f64f07ce8c270242d5b5d9450562a9c88db5117dc953	-
lib/widgets/expansion_tiles/person_data_expansion_tile.dart	1-64	Dart-Analyzer	88f50ec1899134a8b0853a02a791603e6be038d55bf9af0414456244cb0f024c	-
lib/widgets/expansion_tiles/social_media_expansion_tile.dart	1-2740	Dart-Analyzer	89f5a6e4cdabc5703a38e86c08574836fb687a82dae5a83e5718ff05ca99a5bd	-
lib/widgets/expansion_tiles/texts_expansion_tile.dart	1-153	Dart-Analyzer	95fb2d5875b795c90411dba660a6e2ccf838db107c2a4ee830e09d3ffe303261	-
lib/widgets/expansion_tiles/voice_selection_expansion_tile.dart	1-168	Dart-Analyzer	0266b0409431658e9df00bbc515c65bcffdeccd0a1228545addcacc3efadb9fc	-
lib/widgets/first_avatar_intro.dart	1-109	Dart-Analyzer	addbf3e5c9e9fd8d85d6547f4b1d07a8da8211ce4101244cd545f58a2340bc14	-
lib/widgets/gallery_storage_usage.dart	1-219	Dart-Analyzer	1c04442fd8e9ae325855183602cbda7a1d907a541308e3c860b166e7776dde4f	-
lib/widgets/gmbc_buttons.dart	1-135	Dart-Analyzer	7b633d00e565b3e0e9d3c2100b5e8712f633a998a5b8441631689d33d8f966f4	-
lib/widgets/guest_avatar_discovery.dart	1-321	Dart-Analyzer	9ee2199cdeee3527fcb572097a89887b11d9312ed28a1c640cb4dcf30519cbb2	-
lib/widgets/hero_chat_fab_button.dart	1-67	Dart-Analyzer	6655de26b37f772c74ae7427ecbd05831a24bc3739d3820392a9d490c0b5df75	-
lib/widgets/hero_chat_icon_picker.dart	1-402	Dart-Analyzer	1807f4cfafa1c62e0d53d5a66a0226aaed0c543a83420fb17ae991c162c4c259	-
lib/widgets/hero_sound_button.dart	1-197	Dart-Analyzer	a9589032f770495036cdf983090ea2eec6aa676210e4b0c805c97fe51ec0b437	-
lib/widgets/home_directory_intro.dart	1-79	Dart-Analyzer	b8613442d213378e2e4e52bc33818031ea3614007c71cc069d3f5aaf4c536885	-
lib/widgets/home_tab_bar.dart	1-89	Dart-Analyzer	eef70833b29911a0db0025efb552e2c568aa87893c0917f85d5de3e01b29372d	-
lib/widgets/immediate_delivery_consent.dart	1-33	Dart-Analyzer	80cb9dafaab7b9b2d0b9ffaf8e572afc5a364c7d555a9e61e15015464894b5cf	-
lib/widgets/legal/contract_links.dart	1-30	Dart-Analyzer	7d512f82c6f95fdf1866133bc542b95b4091c721dbb23f570e454287d3da77ec	-
lib/widgets/legal/imprint.dart	1-33	Dart-Analyzer	f4ea2a880ce8ff18d3183e748a3575d8e81c653128c39c63ebc7d751d112571f	-
lib/widgets/legal/legal_static_page.dart	1-80	Dart-Analyzer	9c176e41d21f39db69c324e1485bd19cd1d944a1bd6782c0634505aabf395876	-
lib/widgets/legal/privacy.dart	1-33	Dart-Analyzer	92a5315a05e51c097db8dd1c50e570a91e724d5d279121c00b2ca887b7dabb10	-
lib/widgets/legal/terms.dart	1-36	Dart-Analyzer	7ce437b51640d571e65ce9284c93009106e80f34c26a55db17f6036a6f4e1ab3	-
lib/widgets/liveportrait_canvas.dart	1-210	Dart-Analyzer	57e96b0ea7b3ab1564ab18327ab1560617a26ad7a34f40fbe7335da31b9f8541	-
lib/widgets/media/audio_cover_icon_stack.dart	1-79	Dart-Analyzer	588bdcfac6683c3a5829a70e38a7f08a4db008e6968c8a9f070361cd4c09ec5a	-
lib/widgets/media/audio_cover_images_overlay.dart	1-779	Dart-Analyzer	b91f025820477c5a9577ba3a3a3ee8313fa2f922112bb455348bd2a425fab89a	-
lib/widgets/media/audio_cover_rotation_widget.dart	1-229	Dart-Analyzer	155e7aaf8b43f71ed5947884e99ccfc59f92c6b286e3a91d141de5715e6a2394	-
lib/widgets/media/avatar_setup_preview.dart	1-313	Dart-Analyzer	be646cea1305289e48c98bb04398119d5f026ae0a138760415040b92b0e79794	-
lib/widgets/media/blur_pixelation_filter.dart	1-132	Dart-Analyzer	c9f10549428ea43d27d1395e582a329b8fecc95977ebcf4caccc53890977c0d1	-
lib/widgets/media/confirm_playlist_asset_removal.dart	1-31	Dart-Analyzer	d0251c23c1ebcf557656d9de6b2a2ed536207bc18ea220a3d61fbc9bfc8e3317	-
lib/widgets/media/details/details_image_media_section.dart	1-1008	Dart-Analyzer	8f5bb050b5d4de2c08d804d01b120c0117b6bc0d56903b8f546e5a1ad39077ea	-
lib/widgets/media/details/details_media_navigation_bar.dart	1-234	Dart-Analyzer	773b9f774df4106f02c6138c8640e80904fe6c488520a7a18f022e01af673b70	-
lib/widgets/media/details/details_media_tab_button.dart	1-72	Dart-Analyzer	cd2522c0056af1f6376896a405f3910e91bb7261c62af28c0cb36fa148e751a8	-
lib/widgets/media/details/details_video_media_section.dart	1-1050	Dart-Analyzer	7fa639c80e5ba9ff6fe7a0be328d85624a81762984048f156626174c929e5832	-
lib/widgets/media/gallery_audio_controls.dart	1-99	Dart-Analyzer	c0e031380ed9cd4f75babb38ee2aabef41ceec468a0bc93c5ce639f610ebb4ee	-
lib/widgets/media/gallery_network_thumbnail.dart	1-185	Dart-Analyzer	2981ee2925d7aeab1793a9efa7d1dd6739865625e8e9b598a93316f62f938663	-
lib/widgets/media/gallery_video_poster.dart	1-253	Dart-Analyzer	9e661fa73b029953e6c2c7e0544e625ad8bec362cce4f6e493fb2bd6fb3c65c9	-
lib/widgets/media/instagram_reel_embed.dart	1-238	Dart-Analyzer	587d1fbf4dc1581c877444a5525f7504f4528bf97c69bac44437892b954c1fdc	-
lib/widgets/media/media_progress_dialog.dart	1-98	Dart-Analyzer	31c1c79afd764cbdd75a565aa19f2660cce14c61ade76b745ee4d2a5ce357431	-
lib/widgets/media/parental_advisory.dart	1-31	Dart-Analyzer	650bd6f96e0e5eb3cd6545a2a387bf644edb94e5c85631d23c02810ea5e43145	-
lib/widgets/media/playlist_audio.dart	1-174	Dart-Analyzer	5d43d0690ea6186557d647569a72003f01f06aa8a29f8afd6a77d6515fc27f26	-
lib/widgets/media/profile_image_crop_dialog.dart	1-216	Dart-Analyzer	86014b2e251a7c015d49055b93f8e4e9e5705aaaaff3a81f913a544b14f4aab0	-
lib/widgets/media/profile_video_clip_dialog.dart	1-840	Dart-Analyzer	0676b6b54a2f5fd463bfa4738de43575cdec7fc38f6b7b9a7243c3f1ecb96d53	-
lib/widgets/media/song_preview_button.dart	1-318	Dart-Analyzer	e324f073124f9e12f9de3264d53ee7f28ba70af86cda323a5d02e488115e2a52	-
lib/widgets/media/timeline_audio_slider.dart	1-95	Dart-Analyzer	42b3f8cb8aee4ca172bb3c7882edfa066a5e62d5eb7f0369a146854c161d85dd	-
lib/widgets/media/timeline_media_overlay.dart	1-1225	Dart-Analyzer	521db46832f996b148e794c0b576296299851144cd195f75676b008056f94840	-
lib/widgets/media/timeline_media_slider.dart	1-445	Dart-Analyzer	ba5fde50d3a45d719a688435a9c8628a3cfd4f2c83d1d2aaf4a17c53b03d0187	W365
lib/widgets/media/timeline_preview_source.dart	1-66	Dart-Analyzer	0250045b091fbf1ce2b9e12edb5e58712fa71f136b98e73a42069c7d2258db50	-
lib/widgets/media_credit_loss_dialog.dart	1-69	Dart-Analyzer	5148af50686e5df2bc07d1b44e0cd649a4a65baad968e4041c9c8615361372a5	-
lib/widgets/media_music_rights.dart	1-493	Dart-Analyzer	98c3b3146ad80c9559c5beede79924e433529fd579e2656cc4aac4bed428aefd	-
lib/widgets/media_price_amount.dart	1-120	Dart-Analyzer	4302e65032844045b46a4163436cf045dbe2d7c2438e055d63f8ce258b49bf49	-
lib/widgets/media_price_editor.dart	1-885	Dart-Analyzer	1ba6912899771f699636e89d565d24ca15ec02c00b9824f393572629abab986a	-
lib/widgets/media_purchase_dialog.dart	1-977	Dart-Analyzer	c03d56a5e9fc246369229af888a5874dae169f4ed05d491205c755d3909019c6	-
lib/widgets/media_upload_widget.dart	1-418	Dart-Analyzer	575c833a36fe9f781d4bdcba87dc905da31337ec209f29ee27b84664132ee9b6	-
lib/widgets/moment_viewer.dart	1-359	Dart-Analyzer	15587ffa3dc07c936b4105426f27a57b7970ab4e15ef257a3f1d55b680cb2c43	-
lib/widgets/password_gate.dart	1-40	Dart-Analyzer	7e82208f2df427278faa9d8fd748563e57b345984333bf092724d33ad1d6ab66	-
lib/widgets/payment_method_selector.dart	1-249	Dart-Analyzer	423115465739d8218464abd6cc5d7634235dce9bfae239d08a1c9ab39541a673	-
lib/widgets/playlist_cover_image.dart	1-105	Dart-Analyzer	e112197e0aca420161bdf9c0fa46744efdcd0709904ffaaca027da37cb89e247	-
lib/widgets/playlist_route.dart	1-150	Dart-Analyzer	076189e0e641ea9da389bea7e4fd8d1043c01c21c84cdc8f7d1ef817407ea91d	-
lib/widgets/playlist_schedule_summary.dart	1-142	Dart-Analyzer	3c57b6049954431408f28853fcf0bada359bd36b2fba3fbec9cbbc3c1095f929	-
lib/widgets/prepared_answers.dart	1-638	Dart-Analyzer	24962a619a4c7dffbfd49f360defa21de3112597349a2622883d3bd7f1f0e296	-
lib/widgets/prepared_voice_button.dart	1-579	Dart-Analyzer	f05b136e224c98121933cd56d1dcad90bba0a1f39f404b5613492845c82b42a8	-
lib/widgets/primary_button.dart	1-78	Dart-Analyzer	419472a6e4f3bbeec2f170c211f50d6751205bb1dcc566672e245a7109e378e5	-
lib/widgets/profile_contact_fields.dart	1-287	Dart-Analyzer	b410ce36f6daf34c3553417991b709a55a8f537660b6c5a3e6cfa3afbd4b8640	-
lib/widgets/purchase_receipt_button.dart	1-95	Dart-Analyzer	dd7ef66430dc8a1c0280cfab2ca0855f0a7bdba0ee29edac62d943974dbe76eb	-
lib/widgets/purchase_success_dialog.dart	1-133	Dart-Analyzer	79a1695f54a865ed1554d8ea02720cd1abac9896a15ee16ff61409d6126db239	-
lib/widgets/responsive_content_wrapper.dart	1-109	Dart-Analyzer	ef169509d6af790cde9f7aa943457a19daf06c00afa86f690ceb62ffa10e194c	-
lib/widgets/safe_network_image.dart	1-48	Dart-Analyzer	299d12e58214736d4ad65e759d4b891fd8ed0221d2cabfa38f12cca63203c598	-
lib/widgets/seller_disclosure.dart	1-557	Dart-Analyzer	07db1c1a86593b6f561909416f68744adc153659fc81529955f37d9dd65bf20b	-
lib/widgets/status_widget.dart	1-195	Dart-Analyzer	2c7f761f82be4898e5ac8b5ede75c59cc160e820fe2a00787ed15ac25b766105	-
lib/widgets/sticky_avatar_nav.dart	1-82	Dart-Analyzer	d6df9cc4ae8e717e9718c3da3b62d38f68a05ca6ea31f4186f323f2eca29501a	-
lib/widgets/storage_plan_card.dart	1-286	Dart-Analyzer	1084ccb0decdd3a7fc0472df55fef694211394e8e36e5ea8e80009ec3a07b418	-
lib/widgets/text_input_widget.dart	1-102	Dart-Analyzer	e0a1ac0d4da7f2310af64fb0273745411bbe40a11b99cb6af9d580764245a190	-
lib/widgets/timeline_ad_slot.dart	1-721	Dart-Analyzer	c1d789e69c08d661cc89f2482e8ee122f01c301c56fbd9e84a5804239e64237b	I541,I545
lib/widgets/timeline_cart_sheet.dart	1-939	Dart-Analyzer	ebdb3bab3018189926876a29aef3440c04e54a56b57459d9322c0aa8aa767274	I235
lib/widgets/timeline_items_sheet.dart	1-684	Dart-Analyzer	2f7fb53d8fea7ef5f844ec359c8d65f8ab6462e1bdb3cbed6a84ceae09a9e446	-
lib/widgets/timeline_offer_dialog.dart	1-353	Dart-Analyzer	b8281d89425936a1b02d21d68f61289f4fd91ffd2168f991e0ecd0ff293bed94	-
lib/widgets/timeline_product_row.dart	1-594	Dart-Analyzer	518cfda2093a4927d9431a7f0188a251bd4e677f554d22662a4d7b89f301e358	-
lib/widgets/vertical_media_feed.dart	1-1580	Dart-Analyzer	841149df0a7123500d269305e7acbb5ac35a345314a1e449ac393abb27f3307e	I262
lib/widgets/video_player_widget.dart	1-166	Dart-Analyzer	91577d677985ecf72472f5961f585cfebfd04165595f6dc4155393aef1acc87a	-
lib/widgets/viseme_mixer.dart	1-10	Dart-Analyzer	143b712f1cfea5ee3c128f4edcb6dc23fd664dce82ccecc0be7256e44d0982e1	-
lib/widgets/voice_clone_consent_dialog.dart	1-67	Dart-Analyzer	cd1b94da8133a5484b8428c8cb6f4327d7aec408dd9092bac5747ede1e19fd97	-
lib/widgets/voice_offer_button.dart	1-82	Dart-Analyzer	a98d8527fbdd065b507cb853708844f6688479ecbc8792102aa9820efd4596f0	-
lib/widgets/youtube_player_web.dart	1-111	Dart-Analyzer	70d90cf23da2beeef9caa53d43b3fd872a34ad1c627c75c3d181ae3adead3598	-
linux/.gitignore	1-1	Textkontrolle	5ded4f1a9d10d34bf6ee5beb0711d88ee2ef07b0f07ace9ed77935a246e8eb82	-
linux/CMakeLists.txt	1-128	Textkontrolle	2de8b771a1fd68ea21b927062e2581823a4b7b3507145a38adbe414c61d04489	-
linux/flutter/CMakeLists.txt	1-88	Textkontrolle	787189e2623313cfee590a0b553338eb9fc68b3af922ddd77c5d39c75f989aeb	-
linux/flutter/generated_plugin_registrant.cc	1-35	Textkontrolle	1f88b5b637c764c5173eb0bf2c94ebdc54a148a79d763f428f3225ab03d0910f	-
linux/flutter/generated_plugin_registrant.h	1-15	Textkontrolle	00f93bb5b1faefdede8f6065df327522900fb0b8efee86bacf424fd947ed14bb	-
linux/flutter/generated_plugins.cmake	1-30	Textkontrolle	5914c76f109f120ad112da8110ca34ce5980085533c47c6053a7a902e60593db	-
linux/runner/CMakeLists.txt	1-26	Textkontrolle	8cdcfd911e770fd7d511c97c7bce6559486a815352a47c953f7ef632e236d2cc	-
linux/runner/main.cc	1-6	Textkontrolle	ea23f7cdf74091d63bba29ef60486370b766157b848f0cfe62bd8b1c1695a0c1	-
linux/runner/my_application.cc	1-144	Textkontrolle	83565c9f0df3e04e509ed9b38ebe57ac4ce5a642a7aa1dd788432d836f27c00e	-
linux/runner/my_application.h	1-18	Textkontrolle	a044da4b485c93d0e1a79c62356b22c8856dd2bab537ffb6a9446fc905131316	-
livekit.yaml	1-23	Textkontrolle	f82b80a6d66908bf4ec7ce2e825d65d00de0ca018b437b14dfe498a42c4224a0	-
macos/.gitignore	1-7	Textkontrolle	ffec1a0bbd70547186b82ad4e49089bafab2de309b89de97c776d70debb179fa	-
macos/Flutter/Flutter-Debug.xcconfig	1-2	Textkontrolle	802714a37a8fd3065fb3d8e21cbcfbb3147c7ad25f25934b64590085aa9f5b28	-
macos/Flutter/Flutter-Release.xcconfig	1-2	Textkontrolle	d575f436f8bab30d7096792396e73b65db242edc01913c4123d2c29e713b3a6d	-
macos/Flutter/GeneratedPluginRegistrant.swift	1-62	Swift-Parser	b17558d4ece40024ad890ea541f912239a5671f982203d96c838faa53a81ea35	-
macos/Podfile	1-71	Ruby-Syntax	f2c4e0b8300f88c61b25d88140c520a1b9c26c595c3c1429e6fcff7de7dc9d08	-
macos/Podfile.lock	1-1677	Textkontrolle	377926262c23ac3c372ed26952194bea5b70349c751d962d638ee1bf6ae04444	-
macos/Runner.xcodeproj/project.pbxproj	1-858	Apple-Format	a495e13ffcd7814415717067469090c2b0ad093cfc4a2c6c08626c2a45c2c3e9	-
macos/Runner.xcodeproj/project.xcworkspace/xcshareddata/IDEWorkspaceChecks.plist	1-8	Apple-Format	dfa0f9bb85b95ccba9c6811adadf8cb407fb5d52088e89db83ebc308ec448542	-
macos/Runner.xcodeproj/xcshareddata/xcschemes/Runner.xcscheme	1-99	XML	86035dedd32cd2601c3fe0d4953fc6a1afb1a2f7cff1d14f0f01d7769f24036e	-
macos/Runner.xcodeproj/xcuserdata/hhsw.xcuserdatad/xcschemes/xcschememanagement.plist	1-19	Apple-Format	515816643b9e73d19332ae799dabda7ebe4830a0277fd7d0b054733623046ddb	-
macos/Runner.xcworkspace/contents.xcworkspacedata	1-10	XML	465e6de5660384eb6832e8078920ba6cd5305c445cb29a24a86a2fda4aa6b67e	-
macos/Runner.xcworkspace/xcshareddata/IDEWorkspaceChecks.plist	1-8	Apple-Format	dfa0f9bb85b95ccba9c6811adadf8cb407fb5d52088e89db83ebc308ec448542	-
macos/Runner/AppDelegate.swift	1-13	Swift-Parser	ce9dbe45a57c59e85519da50a26c471615b9c8cdd85a8f4a39d2e480e62a4af4	-
macos/Runner/Assets.xcassets/AppIcon.appiconset/Contents.json	1-68	JSON	bc6ba8105ca69651aeeb77358851590de295dca04681a1d58c0f449641c242f3	-
macos/Runner/Base.lproj/MainMenu.xib	1-343	XML	be9e9ef8469d3262370e0f0b855ed163cbf9c8362c59e330b2ffe63b86fa42f4	-
macos/Runner/Configs/AppInfo.xcconfig	1-14	Textkontrolle	97b82c994ae3395ee05b5fd7b93c07493e1ef5cffc6d3fefb45e319d0d1eb585	-
macos/Runner/Configs/Debug.xcconfig	1-2	Textkontrolle	8067d533ef6593760baad9a9855a786a7a77470fcc3f0925ec04fe43bc1ac4b0	-
macos/Runner/Configs/Release.xcconfig	1-2	Textkontrolle	7a6a4b4d973a23052fa0a0388dd261e32d311d7b66ba1bfc3b914b361808ac61	-
macos/Runner/Configs/Warnings.xcconfig	1-13	Textkontrolle	0e341a392b16ad302d12890aa3dac9257a6c10ece685437604259a85341645a3	-
macos/Runner/DebugProfile.entitlements	1-22	Apple-Format	f391f6dac72056c62f5464caf78cdf3ee802452f4a3613c431915837d597a25c	-
macos/Runner/Info.plist	1-36	Apple-Format	9c0235946faea787eeb1ada93ccc5bb9025957b48b3332103387f9de5c4076b5	-
macos/Runner/MainFlutterWindow.swift	1-15	Swift-Parser	65c9613c11bcedfa51416b16c975d8ba6ff12b405fc19d60db8755d92e86d9fe	-
macos/Runner/Release.entitlements	1-18	Apple-Format	cdff312c0babf51d6f59b2656f0236502a633a165aab8cb09cfad2df2cd47cef	-
macos/RunnerTests/RunnerTests.swift	1-12	Swift-Parser	6bc180bc77c7def7a21d197233e25dff42cc493ab9d294632edafc18fdf0ac44	-
modal_apps/liveportrait_ws/app.py	1-7	Python-AST	c887408efc257dc576d7368035274fb6980ca14db733f0f3a75c57d6aa05ce0a	-
modal_bithuman_agent.py	1-103	Python-AST	87f42723e1f956ca8b9d63bf51f7209bdf42fe46d7df50736cdc77fe10ab0bcd	-
modal_bithuman_complete_agent.py	1-500	Python-AST	f9fb3d733a3c75124978831348e8fda27a04401afc45fb8a7939cce36c35cc96	-
modal_bithuman_elevenlabs.py	1-236	Python-AST	e98b2ddb1727bc71d231dd8f70b606114bb3c92daf84deabdecb01e981a53768	-
modal_bithuman_serve.py	1-8	Python-AST	6fe1220dec5cc0276ad70d3a320336e2d1fb36b0f79c5b5c633c2745e1c23e74	-
modal_bithuman_worker_serve.py	1-422	Python-AST	b6ab083ceffac984cb05509445e291179e9fb5780abb13c41675555844aa2f78	-
modal_dynamics.py	1-824	Python-AST	a35b7359255cf08ee5b4d9c75fda98dc5a7f521d045455a1e3318b024b5331b6	-
modal_liveportrait_ws.py	1-66	Python-AST	30b4fe15caffe1d59f7b3ee0e29316310f35b2034a443b1ec268adc3677ad82e	-
modal_setup.sh	1-43	Shell-Syntax	98d10cbcd8fe9c1dd412e149b9dff74e2ea3e5000ee2c411b05a411522932ab5	-
orchestrator/.dockerignore	1-7	Textkontrolle	be66ed656aa90cb7c3285df6174e7e21b0f7dbfc5c945e2396d08b8e1d4db1ae	-
orchestrator/Dockerfile	1-28	Textkontrolle	c55ef667b89089bdfe6358f6024f1c0fcdc4c9507c839c4d3d3fb5700fbef267	-
orchestrator/dist/eleven_adapter.js	1-80	JS-Syntax	fb9563d17dbc4eed12aff299de8cf404983d12766ab7fe35ff19d247515aff32	-
orchestrator/dist/http_wrapper.js	1-172	JS-Syntax	0e1217fd33bc9f1bbb97ed61406cd179279f1dd2c9e39e8a929956ddfd5af919	-
orchestrator/dist/index.js	1-146	JS-Syntax	5f9d1a703d423a85d0d6970eb5df2401eba37cf873107cdd12e719ac484d7887	-
orchestrator/dist/lipsync_handler.js	1-158	JS-Syntax	a788e074332730d40a84855e60bd515049bd1d617e55854649fa9dd7e0d5409c	-
orchestrator/dist/speech_access.js	1-23	JS-Syntax	9788951c8efffacf54afa71d0423685cd4108d97d6481b0b31b07debc321fa68	-
orchestrator/dist/types.js	1-1	JS-Syntax	8e609bb71c20b858c77f0e9f90bb1319db8477b13f9f965f1a1e18524bf50881	-
orchestrator/dist/viseme_mapper.js	1-46	JS-Syntax	ac5c39b39a31438fd8cfc376fb891868b99b342d6b5145162ffbc33125122217	-
orchestrator/ecosystem.config.js	1-21	JS-Syntax	136bdf5a7b4f116aecbc503c998b8acd9bf06f16425e5e9e81129e269c0a97b3	-
orchestrator/lib/l10n/untranslated.txt	1-1	Textkontrolle	44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a	-
orchestrator/modal_app.py	1-51	Python-AST	02b16a514397be3b983b3a8405bb4f8618e1b50cda682ac65d5ab73737fb415f	-
orchestrator/package-lock.json	1-1599	JSON	3cf3b97c5ef6347f6f5ac415afe8c7a99f99d48f2be3e373bfd01e89ce9a7809	-
orchestrator/package.json	1-27	JSON	0c7806f7beca85878584447b567aeaec6e7866626db8d5f74c3a83bbcf8c1251	-
orchestrator/py_asgi_app.py	1-616	Python-AST	320d7a4824db72881255973e2d4772185f63f33f407cf8f8562379c527704d68	-
orchestrator/src/eleven_adapter.ts	1-106	TypeScript	af320b27815e4d1ccfd0fe7b335593f385f7403e9717bfb4f46dc7b1be48075f	-
orchestrator/src/http_wrapper.ts	1-169	TypeScript	23f9495601e38fe9ae43678ca83c2c00b94edbc4a275e30a26e34d7116792077	-
orchestrator/src/index.ts	1-174	TypeScript	834d2e65b5cfa022d18bf2bc558cda81239f01aa9a085d5e3b4ec8579e791d10	-
orchestrator/src/lipsync_handler.ts	1-155	TypeScript	ee6fd8ee4f67cef1f5e67fa469995029080389312ea2573ad2e4e00336fa3f04	-
orchestrator/src/speech_access.ts	1-19	TypeScript	985a4ebbd72544ce09441a1070fb76a679c9474cdbf28bc836f4a6693b81dd10	-
orchestrator/src/types.ts	1-26	TypeScript	1c893e2b40abf5b5cdce74841c0c79926047b3cb738cc5f33ec0dcd86b93b668	-
orchestrator/src/viseme_mapper.ts	1-50	TypeScript	7c811bad42393027c5ff39dc8ec0a00cc537c11cd3659f97bd0791443a1ef3af	-
orchestrator/test_speech_isolation.py	1-190	Python-AST	2f1102e3aeb0e84ba9e4d5b9a18b1bb984126625efe8708f3bfec95b28a7cce5	-
orchestrator/tsconfig.json	1-18	JSON	c2a8d0e1c3cc672a8b3f0e5ca67967182a952da58dae67caf04ac711a4d59fa2	-
package-lock.json	1-2481	JSON	7a2187292d21471e84509fcf18cfe147aa7c22fb035a3080663029713a20a7a4	-
package.json	1-8	JSON	88b786fa4e56edf4662562ac55f346d2bd832da059e8966c99c0e6b079f2c611	-
pubspec.lock	1-1775	Textkontrolle	76bf4411bb8054cb3e792b362f2b92421224e03824a7871b0a5f778c7e17091b	-
pubspec.yaml	1-176	Textkontrolle	66cd42bf039d48d466235bc5f5cc2a7a8b64bcea14a19396803f5844b38f2d75	-
requirements.txt	1-3	Textkontrolle	6072d11ec0839cc60c91043a19c64a6d5f774820139d0c36b5badae8b0f8163a	-
scrape_sunriza.py	1-187	Python-AST	0c4726f13b84b4327943b90dbdf01dff6203edb9042cba59fd62b7530524b401	-
scripts/apple_firebase_config.py	1-81	Python-AST	69e263b6ed382b6b8c6a76c43f96a57c6c478b763ed0c2287bcdc5a7a41122cb	-
scripts/build_web_release.sh	1-35	Shell-Syntax	15c2f65c55fe80d61174b21cefac356e6cf02f6054da545345244f3e0f508702	-
scripts/check_stack_versions.sh	1-62	Shell-Syntax	12d80d9613e68091705d21f777887e2d1ce551d4960f7cd3814c913936ecd63f	-
scripts/cloud_run_tune.sh	1-54	Shell-Syntax	05b5bfdb88e1155017ef285abb5d3d09f909d6355473d310665a07434c08cae3	-
scripts/cloud_run_tune_all.sh	1-37	Shell-Syntax	53690ea56a0d2b9f11199d88b3eb7f6f5ecf8890979ce5f6233ed366d61412bb	-
scripts/createIngress.mjs	1-45	JS-Syntax	455cf2f030147ebdad74888cedaca3a4205c737a1028290a0a26ca760b04f096	-
scripts/dev.sh	1-78	Shell-Syntax	5ddd418448d2c780e6aef500fa0b2b46f45d77ff690278795f172a4c1c21a679	-
scripts/dev_all_mac.sh	1-42	Shell-Syntax	71af62df61eac52af7a8c151bb8a81b14a8324ec48c45ed9a849482adb2d606b	-
scripts/dev_web.py	1-116	Python-AST	35e5a103bd76b8af986b54d2e5b32ed30885a4ef60b1415b2cf22c65b7717703	-
scripts/finalize_web_release.py	1-129	Python-AST	47d1e4e7e736e4f5f223eb4d2de6b0f66773251dacd43a31b806a0608dca8318	-
scripts/firebase_deploy_all.sh	1-61	Shell-Syntax	d85e687ec5763b0887e8ba41db3704414e9c912b3a35faccca023e5e4645e0e9	-
scripts/import_personas.js	1-130	JS-Syntax	41179fd075f484c6632bbc46c6e6e7c246cba6f95dfd523100f4645634dee75b	-
scripts/install_git_hooks.sh	1-19	Shell-Syntax	02861158b3cb15f761a4b1a6d6d8f8ecc77955d4cbd3bca2ec56bdcf446c8b81	-
scripts/preview_web.py	1-154	Python-AST	c2a2f441713b53585518d5cdcc8db2cd7bd2b36c0eedc3e0910e61cf657d8b21	-
scripts/provision_provider_secret.py	1-42	Python-AST	87c28601e640312031a1d8ad13232bd9175e5651b4a0b2b064fc6c0b4a11961e	-
scripts/release_stripe.py	1-251	Python-AST	8e1ba9043f495a9dca5bcbb03ba6608372071b47c366866a69d173bdf2066441	-
scripts/set_tts_secrets.sh	1-54	Shell-Syntax	118e46e521865ea9552f516b5d144e1d43621f92a5cd5749b6901480a573b06b	-
scripts/setup_ad_connection_storage.sh	1-30	Shell-Syntax	413e3519106831734af4c3e98ff20f3af10b55051a71097cbb11dd1ce8afac84	-
scripts/sync_lang_from_template.py	1-37	Python-AST	c9d8c957d5a287af12abf70b473dd16ae0a6e04af7db4d21e0ab815b6db7bd8b	-
scripts/test_release_stripe.py	1-82	Python-AST	7ab4fd8dff0f845b05b574a6fa664f2b0318c2b4c4d99b5edea7d2fa8becc6e4	-
scripts/update_lang_translations.py	1-256	Python-AST	07ace7c01a3c5c23849f6b29a9df13425075c1b007188bd9a02ca4bd2064caa2	-
start_avatar_service.sh	1-20	Shell-Syntax	a2193159645eedc7e3f13a944fb7bf0b410d2afc1b5325b685c744568196a988	-
start_bithuman_backend.sh	1-33	Shell-Syntax	d58475ff176498b9cab7fa4894bea7551f1613fd8162639743cc051912cbd65d	-
storage.rules	1-192	Regelprüfung	8efbdbf06818c03cd2c12d25f407a119812f079b4dd584c321d05c2541ade803	-
test/audio_cover_draft_test.dart	1-150	Dart-Analyzer	8816990f86a1f0f073b977dfaf65e2608dcc7ddca95823b60c744063ee46e4d4	-
test/auth_password_reset_test.dart	1-107	Dart-Analyzer	191b253bfed2ac9c645924b76ee24f959c81ca602bfaf435c1e3b1a0b4447de3	-
test/avatar_bookmark_test.dart	1-189	Dart-Analyzer	8e1fae6506d5ecaa3ed3e922e996342bcd9b90b980786c20ca503293ff63b8fc	-
test/avatar_bundle_editor_test.dart	1-147	Dart-Analyzer	2aced8a05601391efb9218ff75dd07a5e130c4068bb24e05a540262da43091ef	-
test/avatar_chat_turn_test.dart	1-266	Dart-Analyzer	cf9abf91a71db12ecd361b5d0f614cfddf6232388890e2dd3f11af25ca6e081c	-
test/avatar_social_menu_test.dart	1-130	Dart-Analyzer	eb569ceb226f745732c81dea81234249c0afe2b4f4ab1b937bdac6472a74eaef	-
test/avatar_start_slot_browser_test.dart	1-46	Dart-Analyzer	26b96d3b304236199b89ee18ae1c219cf86be022967a3fe951445e4b758a4fc9	-
test/avatar_swipe_test.dart	1-1725	Dart-Analyzer	5d60366b2244ffc1969230b58b5a623fa07d46836117586241966885ccf5f128	-
test/backend_work_limits_test.py	1-241	Python-AST	9f18c6d484373737a959b6a8e8f6aa79e3f6681347528f1605c8ba4cd7ec66db	-
test/chat_ad_banner_test.dart	1-100	Dart-Analyzer	59d4e2d879388b4e05e8439420af103296cb2386b0bce250f30c8982bf5365e0	-
test/chat_turn_protocol_test.py	1-749	Python-AST	f09899f3890bab797030cc3f52a25065235821c4f394c5640a5173159ef9a71d	-
test/circles_view_test.dart	1-363	Dart-Analyzer	85d4a8087ff0dbedcfa08244f5bb85e877b471bae747c1c61d293f34c4138abc	I11,I12
test/comment_names_test.dart	1-115	Dart-Analyzer	ca8a87d8933f5c5ea74c9e6a964de6198f53b8fd142a619ce7e94b56f10d3ee5	-
test/comment_panel_browser_test.dart	1-407	Dart-Analyzer	2eeb31f2f2f4f84b59d215890f96ab3eb2d6999a41e3e0f2e0c07d531882b1aa	-
test/comment_writes_test.dart	1-144	Dart-Analyzer	7ab7b8fb750c9c220952058b8405a9e8efbca604795dabc8453fa50b89a1f7eb	-
test/credits_shop_view_test.dart	1-121	Dart-Analyzer	145f2d8970333016de5b88f6cad2d54f5d76c7af2f929c483eb4d28c71f2e91e	-
test/deferred_route_test.dart	1-56	Dart-Analyzer	e5eaa268c3f53736ebc304db8186994a9d94d2f3f05bac094c375bdd0c6c8188	-
test/entry_heart_writes_test.dart	1-92	Dart-Analyzer	6bca7c70fb57e0c32369cf5e979221d36f0662eed405ba531a5f3feb9b8d3903	-
test/fastapi_memory_import_test.py	1-345	Python-AST	6a11409a359c1096279692fcdb17239874f29ee6bc7da27ecec14a1ab50eaebb	-
test/favorite_access_window_test.dart	1-161	Dart-Analyzer	01dd5702bcc308e594051750a2d41f74bd370bab467ff8211ff1277b85fffba4	-
test/favorite_swipe_route_browser_test.dart	1-162	Dart-Analyzer	117e4e6a5c7a9498cc6340cbc30152a6409e15f19c656fcf764dc3bfe9577c48	-
test/feed_count_window_test.dart	1-263	Dart-Analyzer	eabd9c93d4d268c0c9f6abe89e395cff3dc11fdff1f6ea09bbfbbfecfb72d458	-
test/feed_hero_lookahead_test.dart	1-328	Dart-Analyzer	5b413f1251efdf1f2fe7382d9ae7d9ada651af4ba822ebb4a359bf04a4e48362	-
test/gallery_media_upload_test.dart	1-308	Dart-Analyzer	b0bcdea53dfe1cc10707dd28dc703f132292c4096ef2fbd3f9fa6370e1f36699	-
test/gallery_session_browser_test.dart	1-79	Dart-Analyzer	c15344cb85b07228a8e75c69f003426734517283a1e97278e315cc5c1f04dd2d	-
test/ghost_avatar_share_browser_test.dart	1-52	Dart-Analyzer	6f1554da5e6b58fbadf59d7b8fd129799cd67a5bd246b3769833dee508a66a53	-
test/guest_chrome_reload.cjs	1-439	JS-Syntax	9120bc501a77717e331f4e447c334933dc93c347ca87fdb169c90d1ed65240e2	-
test/guest_discovery_refresh.cjs	1-1719	JS-Syntax	d4d3d09f22270416baf139e78365291e6251a0096ae8cf03fc9c63758be2614a	-
test/guest_firefox_reload.cjs	1-133	JS-Syntax	d272a093db6c6e26565107979a7b1a0e419e15566e33a357bdf1be8e70a14a90	-
test/guest_share_return.cjs	1-8041	JS-Syntax	8e2cbe00452c7c748052f84844d55a8bdf8726c9d47d5760cd13d93cc3487e20	-
test/hero_media_range.cjs	1-1581	JS-Syntax	65b8a29769aac02ab0112ee11c53fbf3e3484aa57ea7749d7a508328ece01441	-
test/hero_media_toggle_test.dart	1-637	Dart-Analyzer	9a0cefbfc5bd4023a54deb74ac5739c67c3f0fa61814abf930a02d4a1007e9b0	-
test/hero_sound.cjs	1-87	JS-Syntax	abee3c5c88bedeb72f2a466493b6a3c01c854b79d86d6484e2bbc4295053a75e	-
test/home_comment_reload.cjs	1-114	JS-Syntax	3fccf5f156e6507d453da234a3c26698900933de32a501211531497af79dc54f	-
test/home_video_window.cjs	1-57	JS-Syntax	e3449b025c9fc8aef7e0d7315ec4c834d8d71c1bc07c98675ee41feda7b98a51	-
test/language_screen_test.dart	1-109	Dart-Analyzer	1fbd267b3ace89a71421ac5126014cdc3b1b5ed752fcf122ec947d6f8217dd70	-
test/live_avatar_submission_test.dart	1-47	Dart-Analyzer	932e4061560b47811d876ae9572464cd0dbd6cadb6b26f19c75b862d7cb3c453	-
test/live_worker_review_test.py	1-247	Python-AST	8f9d4dbd8aeab757c661cf64afdca82321016e9c7afd8394579645fe5c4ced4b	-
test/media_access_rules_emulator.cjs	1-724	JS-Syntax	f8324897b26e0bc97ee91b2a16a57e29c058f3f811cd5b1bc2b46e180e38054f	-
test/media_checkout_legacy_return_test.dart	1-633	Dart-Analyzer	7ead998e2abaa3521f0c5b1f90e17796320c73580223675953a27c7e6f0d1ad1	-
test/media_delete_emulator.cjs	1-490	JS-Syntax	7a03557a57a6d521a055f327bec1343164609d22b80a3557ae0d1b48ca70f663	-
test/media_gallery_actions_test.dart	1-227	Dart-Analyzer	c5173364d98c76cc3badecca28f9cb2c63f2280ade0d7f1a39ad2dc47fe7ac97	-
test/media_money_cases.json	1-12	JSON	0ea95016af104e2ae9e90748f98f95530bb5659a2a37c02dea503172b3644ca0	-
test/media_money_test.dart	1-112	Dart-Analyzer	dcddaea12df70e52969840f28825f724456cf34aaf90952461545d25885e57fa	-
test/media_music_rights_test.dart	1-282	Dart-Analyzer	f454f654c6fccd8ffe4c3113fbeb80dc9755c2d5336cbf8865ed1454e8e78c90	-
test/media_offer_preview_test.dart	1-140	Dart-Analyzer	e2e073d0f6348d7fcc7239f952c480dcdbcdfe83984e8d41d9a32dbe240020f7	-
test/media_price_editor_test.dart	1-516	Dart-Analyzer	4e3f4db4ee1dcafb32ed1dae1ab459f84593e923e6209d906cf43773a996721d	-
test/media_price_source_test.dart	1-110	Dart-Analyzer	3bf923b834c06a94cf18ab0a355fa5bf809a2a822a53f64314c0d5245720c8db	-
test/member_home_owner_pages_test.dart	1-447	Dart-Analyzer	fb96030b8e477c4751bca9ad2d9c9c5afa88f0f0bfa3995e46b5b039f553a250	-
test/memory_import_test.py	1-339	Python-AST	7460cf2060df659ebdb965982c194a3475e55149ff887a48bcbf8745bdb8bd2d	-
test/memory_operations_test.py	1-115	Python-AST	ebab8e3db5e0c2b65d40a05e9cdb998f3481029f61afe05248998a44952814c3	-
test/memory_query_health_test.py	1-97	Python-AST	897538bd95797fb390e8e867a46463a8e7d1045e0bfb084094899a5583e5ac71	-
test/modal_deployment_test.py	1-97	Python-AST	d87fc510ff6fa64c3632021862babb4ecdc44d603b334787301ae7efd32e61f3	-
test/moment_archive_test.dart	1-284	Dart-Analyzer	670b439fa7a9e654ec09d03f2577283f930342bcb9345fd521ecf83909084e0a	-
test/moment_library_test.dart	1-202	Dart-Analyzer	3abeb1b9397de135a74283b2f6995045f47c26f2c4f5d26ad4ed17c1e9f98f84	-
test/moment_page_enrichment_test.dart	1-76	Dart-Analyzer	8ee61ab981f8ee99f761e2fc621782e278f6dcdf6b1b41f3ed9c9481194bcc8a	-
test/native_firebase_config_test.py	1-134	Python-AST	d6835e06aa9797dc9f7919b1decf37ad089ad427c7acd03eb32e1e0556b11548	-
test/owner_avatar_pager_test.dart	1-471	Dart-Analyzer	1aad5a5c7da01b22f224ebf7c693833e2e5030ef01b942761ae120e9c96ef4d9	-
test/owner_hero_reload.cjs	1-1466	JS-Syntax	1f2686c73392d9b873b4202b8e4c678680211ecb7e21cb950acbaa8dd55a0b47	-
test/owner_start_session_test.dart	1-663	Dart-Analyzer	9fde9ba7fcc82856073da682dcd14c4f56b04237fb6ad80311c486844d7b833a	-
test/payment_methods_view_test.dart	1-1222	Dart-Analyzer	f84de20dfca107b8c563e0c2183b32110ac2a7b13cb36d58bfcd914fdd70a192	-
test/playlist_audio_test.dart	1-130	Dart-Analyzer	769fd9ff8ae26713e04e8860d8b94f1b2600d2fb852d697ff98a0f4ef896e755	I5
test/playlist_state_test.dart	1-728	Dart-Analyzer	cfb47ffbfd902e852bfa48968276c791122b278be9f7270b9363f09638bd569c	-
test/prepared_content_view_test.dart	1-663	Dart-Analyzer	bbb6833e9083defb995875e32d9834f026a4ad4f062e618afd7314d3b1549a89	-
test/preview_web_test.py	1-132	Python-AST	7115df8919a74db41fd72466bc9382bd069a20ba9635f167d949683e6ec5f469	-
test/private_feed_grant_handoff_test.dart	1-1394	Dart-Analyzer	ed6a70c5f6a44f2135d9b9543591696f479cda35290424cd269596a0fa5f739f	-
test/private_feed_preview_test.dart	1-220	Dart-Analyzer	fe22c0ad02d4da428f0d1636a0bcffe91ecc5cc390f8b38b8e38e3246464c31c	-
test/private_gallery_cache.cjs	1-1570	JS-Syntax	ec90798ffcc1d74fae664f89d82ca2dbcaac180faf635c2a020c9abae5639e3c	-
test/private_gallery_owner_authorization.cjs	1-637	JS-Syntax	9915122007a1b74225d1d088fc1f69964ba28088852126192eca0f01d5b3a6e2	-
test/private_gallery_safari_transfer.cjs	1-1190	JS-Syntax	1b6ddccfff0da218cd052216be28aeac464212c397ac4a03c2415aade9434b9a	-
test/private_home_entry_test.dart	1-2515	Dart-Analyzer	a14032f4e6eb339317b0f41e71dcb7603cf5d07ad9dfeddef63c476da13f4263	-
test/private_video_disk.cjs	1-164	JS-Syntax	e7de8ebcab85242b3038362e27f23591b7ae6b8a08872f3e99aefa08a79862e0	-
test/profile_media_test.dart	1-1242	Dart-Analyzer	3cfc54aac82bae178ec9e2e58d1bf6f79acb85a48919c92549dc358c10e06718	-
test/profile_video_browser_test.py	1-81	Python-AST	f1ffd8f554f3c6c1204d0cdeff030d3942bcdf875a16d5cc441226b3310a0091	-
test/public_avatar_pages_test.dart	1-1000	Dart-Analyzer	e29ed34373e4118199d3606aa9ddaebf2dbb8b6a4560a43ee47f9a1ef2e748ca	-
test/public_hero_video_handoff_browser_test.dart	1-1639	Dart-Analyzer	b2102df0ef66fdbb26d33542e82b3ce2d7d3472477b6edef8793f42770f72033	-
test/runtime_delivery_test.py	1-138	Python-AST	048a1c4bd23a71fc2dbe4a3eb857db3b564cc020ec2a214f6850e233a8d567b2	-
test/seller_disclosure_test.dart	1-61	Dart-Analyzer	91742aa2f51694a92a8c2ac3aecdc652fb5a28ca0ea385e2a8f23f1ab8793bff	-
test/seller_sale_fees_test.dart	1-113	Dart-Analyzer	878c9f3750be8b0286254d6533dec5023aaaa063e9bf90593a36f8ab2ba8f854	-
test/storage_login_test.dart	1-680	Dart-Analyzer	2c65e5ef9da0170bc7f2066b0b9910fc3c44513a2fea24371851bc4b061565a4	-
test/support/chat_topics_browser_check.py	1-183	Python-AST	209f257ed6fc79367da05c71038ba6a1bd23a304c14fbbc23de57509335a5afd	-
test/support/comment_heart_emulator_app.dart	1-93	Dart-Analyzer	74231c54d678b7e9c90c2e7fc480ab7e053b24e3a1b8a913131765e712dce3c4	-
test/support/fanclub_emulator.html	1-26	HTML-Parser	c123576d19614ab98d085769e43154a8a074671b1aff5b7d035b028713bad674	-
test/support/fanclub_emulator_app.dart	1-106	Dart-Analyzer	9d6e04ba251e307d8752fdf08bc0bc7ba638c965c1a474d2aebd04172eb1adf4	I20
test/support/feed_webkit_check.py	1-331	Python-AST	0cf026af42f9265fde2a90ade1a5b6162d8bbe5906967cba267c159e558f570f	-
test/support/gallery_upload_restart_emulator_app.dart	1-358	Dart-Analyzer	a96ca994b47b465f8d59a92f7bd63ad803067cfd6fd92a370c2cf3837cd6b8ad	-
test/support/guest_directory.cjs	1-179	JS-Syntax	08375d723642c32a8c63c38585a70d23d86b7439e20355fe256e6b56ef025214	-
test/support/guide_media_browser_check.py	1-191	Python-AST	f2cc24fdaccf0e7e925988cc6b1863b51d88276051341a732a7bdf01f90ebcfa	-
test/support/hero_loop_probe.cjs	1-34	JS-Syntax	1e16a89ca822e3220f1b87975bbaf4707fd5f3dd6a4bc07534c4c1b7357d885e	-
test/support/media_gallery_actions_emulator_app.dart	1-452	Dart-Analyzer	4db1d799974d4212a16a864ddd097138705073a5d10ac7f787dff19ffe2d0b95	W72
test/support/owner_list_emulator_app.dart	1-62	Dart-Analyzer	4715efd43150059305cb1224a974262c0c2f0b64ecf31f745c7f5ba4478bc938	-
test/support/owner_list_web_start.py	1-141	Python-AST	a40ff3953a9a6956c41fc42ae36ab6df691c9e8392bdcc83f1487f4fe27d0ece	-
test/support/playlist_cover_emulator_app.dart	1-230	Dart-Analyzer	24423c77e5823da48f8693da59d8f4cfe86bd6cb1a66ab7131de4ff419288ea3	-
test/support/private_gallery_pixels.py	1-112	Python-AST	a4292f46ba4a4d93a6c927b6647b36b9e0ea0ee54fe1c7bd698a9362f12a13cd	-
test/support/profile_media_emulator.html	1-18	HTML-Parser	cce6b8084a79020af266a70eaffb0d91f7d8cbc21e5e04b177175d7fccc8b0e7	-
test/support/profile_media_emulator_app.dart	1-156	Dart-Analyzer	6ee23cbb3292f836902d4e1de03a01cdc8cb04996cb060a536d294f53eeabe60	-
test/support/safari_home_probe.js	1-730	JS-Syntax	851c4e856582dc64780e73270697084756290914bbd110792ecda36986049e2a	-
test/support/safari_home_probe.py	1-97	Python-AST	9b542a4d9229ce7628cfb5a8d38489ea02ae9b0bde8acf3e1ff2f9ac55a697a4	-
test/support/safari_home_worker.js	1-21	JS-Syntax	af21f95ba7192ea9af8eb39e177b36187095317ed01f425d1b001cb9fd38b938	-
test/support/voice_choice_two_tabs.py	1-114	Python-AST	7ac3f3f0cc46e79c49361f63a2a428daa50316724817cbd5b726ec9ab190f434	-
test/timeline_cart_test.dart	1-1792	Dart-Analyzer	cd9180d0d08dba40eff18b0046c1ff52de98e0290684662484f8bb5205da28df	-
test/transaction_history_types_test.dart	1-73	Dart-Analyzer	775339028d488ff3599df407cee6461d096531652508e6a9e4a491b2da3b1511	-
test/trim_video_proxy_test.py	1-47	Python-AST	d833458fc29f90829e87e210552c992c34e4ff5c1687de82d86ec644eaa1e7bc	-
test/voice_clone_consent_dialog_test.dart	1-71	Dart-Analyzer	236229de48f05ced872896dd81796c302dfdf1b7126d842cbd013b6b5973cc61	-
test/widget_test.dart	1-63	Dart-Analyzer	230520fe012656ea0c841710eb66de5326bcee7e881c510aa24c0a4e29300376	-
test_agent.sh	1-124	Shell-Syntax	ea2d4b79279709d072c4fd23bd9bc03559848db87d7b26487571990fe600f249	-
tools/avatarize2d_cli.py	1-73	Python-AST	4fb3d86c590cf6f24e87ddf6bba17fae21ea2cdf0e9bb3dbd8512cd86d8812df	-
tools/create_natural_driver.py	1-109	Python-AST	31d01e850f99bbb94c5040ebf54d5b3b65fd8eaea6cc80846a696999f9d7b564	-
tools/create_subtle_drive.py	1-80	Python-AST	e534f9b2a88905fe3d95e3dce222da635abcad9043ecfed0a971a25500eeb63b	-
tools/download_debug_files.py	1-52	Python-AST	e01fdb754ae7cae282d7875233593b969b8e16c58a5a6f31faa337792492acaf	-
tools/generate_idle_from_hero_video.py	1-193	Python-AST	44f83362548a1eeeb66d799d7bc5e729e19d5734bd87d8d9a2817120135e2709	-
tools/generate_legal_html.dart	1-51	Dart-Analyzer	0b09a6603969d0acbcaefa68ab94df46a8e3e6e668e046bf297c37c80ed389b0	-
tools/generate_natural_idle.py	1-77	Python-AST	f32f069ecf8532d2cfb6cc877ca554e1ef501b2ede37266851274a8e82121048	-
tools/list_avatars.py	1-19	Python-AST	b10d0c47c5722e1b7b3e90426af59d973f67dc91c7f4a16f888b7414c8fef286	-
tools/upload_live_assets.dart	1-86	Dart-Analyzer	322a6bcc69a315db029600a8d9795fdacb7f4eeda34fb5e869e88b7dbd54ee9e	-
tools/upload_live_avatar_assets.py	1-117	Python-AST	99d39a60bfba00bee980c0cf456f90de2a2f42983f26dde63918f46ab4e7ffe0	-
update_secrets.sh	1-39	Shell-Syntax	78977a658743d15250879db36680775b080a28a077f924cfb941815195467c43	-
upload_crashlytics.sh	1-37	Shell-Syntax	41b5566adbc7df08fc1fc8a7f5e7de82d323bf485f8ce0ad59d6137e8fdcb8a9	-
upload_crashlytics_latest.sh	1-32	Shell-Syntax	4f610fcb81579ac8e79e3ae441662cd0c42a9bb716e53257112bbc42d0d994de	-
web/.htaccess	1-6	Textkontrolle	6af61e2200c02ca84deb0f8a8827e02ef0b7bc45e4756c3a117defaa829cdb5c	-
web/avatar-list-start.js	1-2223	JS-Syntax	7d6dc0797318d20e10cdc01ab5a915d112e162cca704ee7e2918e1d8d9693a4e	-
web/avatar-playback-v1.js	1-444	JS-Syntax	9f4514519e5d75de5639d805554fdc659d3e0dd994ae36bea0903483b488cdfc	-
web/campaign-ad-connections.js	1-94	JS-Syntax	c27d7d292888ea216bbae33d49d240ef7cf30bf9f8ab47029c9021d72a39c46a	-
web/campaign-ad-preview.js	1-67	JS-Syntax	6e0f1397fc599caf1a20c787220cf82be6a2b68767b45b25178dbae25d9dc100	-
web/campaign-admin.css	1-470	CSS-Parser	1de1c372f0065c8d973418eeacf24d8b348b11a8b126d945b533992c283a7061	-
web/campaign-admin.js	1-988	JS-Syntax	9dca7d602077ad6d0286273538a2b81afb3ac83ed66bb0adb0f39c8f68eecade	-
web/campaign-applications.js	1-77	JS-Syntax	2cfb142686cc4f3972e2ec97db725153ac7d550548542d1cc6c373577ab623c0	-
web/campaign-artist-search.js	1-175	JS-Syntax	25dbf10c921aea173d2ac5e4cc36b95c2f1b5078ecbfe26abe7eb69f76ead848	-
web/campaign-cart.js	1-236	JS-Syntax	3bfa0b8de2afe5290e6873fc9f4b8106f557bec35c5aca45103dcae73d800d45	-
web/campaign-chat-ads.js	1-62	JS-Syntax	9d516a0ee5faeb2e6f1fe462d533e885190ed96b85e3ed9ad736a9008dbeb2c7	-
web/campaign-checkout-page.js	1-158	JS-Syntax	3c5c98dc98b14f343ec9fc2bbd2e9b694fcc2b87a92d354fa1c1840c56f51fe8	-
web/campaign-checkout-preview.js	1-63	JS-Syntax	b6e33b44941a33146321e79d0f364179974998bf6c4d4ac9128e115e088628bb	-
web/campaign-checkout.css	1-73	CSS-Parser	8549b5b60a72863848a772cbdaa50c5f006bff7fadef8798c850f75020ce5faf	-
web/campaign-checkout.js	1-170	JS-Syntax	8b5b03f387e530bb75c4808b60c6c544c34f9b20be11ce62159de5f27f13277b	-
web/campaign-curation.js	1-491	JS-Syntax	4ea0285c149f812f55f0c61969a0cd481f32ccad9aa743b4d06f777d332698c3	-
web/campaign-downloads.js	1-264	JS-Syntax	9865d581d48040d751e1948fdf4c889042a8df8e286a0b77b0ee511282a59b52	-
web/campaign-draft-selection.js	1-109	JS-Syntax	ad546e04da8aa7101b2d4bcf27544523502923677b6b7922c91403c668acc21e	-
web/campaign-editions.css	1-276	CSS-Parser	38f6e50d2e6e56cce244f05d6a47297eb612698e7499163fca0800127319a699	-
web/campaign-euro-price.js	1-17	JS-Syntax	e5863452f1861944c03c4149f67b58e56a70913f21669bf9f3d11bbfe5234b2e	-
web/campaign-ghost.js	1-72	JS-Syntax	146bd5c71f7f299b72ddeb52ad1e5e7a6359bcfd4ef0f7fb428d041ca4c572b8	-
web/campaign-i18n/ta.json	1-139	JSON	31fcede8e3a2cb1b608c0ee1487ea01eab9c23d76821d4de286deefda1e8a2e7	-
web/campaign-invitation-view.js	1-40	JS-Syntax	f0f3cd1b790390148002da811d4c1bff7c33ca80392db0a34f2fd320b078223e	-
web/campaign-language.js	1-125	JS-Syntax	9cd31dba15ecd59e43961bc3dc0eab3de9a4bc221561cd0d54af2eb9a5055561	-
web/campaign-look-editor.js	1-144	JS-Syntax	9d992df1bcac671085b9e6ddecef555ca50b50594e32f5590927c7bb91c83f08	-
web/campaign-look.js	1-145	JS-Syntax	aad3b9e75c81b46c31311a8957150543a740f1ffbb11bc74b47aae7ff61f5021	-
web/campaign-media-view.js	1-384	JS-Syntax	529ef89b4bc2cc709a8d52c8304d566d0665e1d31bba98334bd7fb86c0410c6f	-
web/campaign-music-licensing.js	1-125	JS-Syntax	3d8df8dcaf13ed549deaf1cd5be66c794c0a53ebef7bf4394197e5efab4a2ba1	-
web/campaign-music-tariffs.js	1-103	JS-Syntax	d72b8ed9f02cc982acf8c86288b10d49443cc75e11edfd69b8f80d318aa48ebb	-
web/campaign-offer-cache.js	1-45	JS-Syntax	afcf58b28ee80e18f53fe014fdd184a02f19b7297dd0c43b352e2a54f55b98b2	-
web/campaign-owner-prices.js	1-38	JS-Syntax	64415323fe6bd23eb076c4355bc391f623bab699210fb474c5b7b1f227aa5ee0	-
web/campaign-payment-documents.js	1-51	JS-Syntax	8b756ef09849b18fb4e34efc6187f82e06035648b418a8894a534356a8fc5f0e	-
web/campaign-purchase.js	1-55	JS-Syntax	f08459692a9df444aab647003de4e809fb5c500b6f451c9cf8461cb5fd2c5f08	-
web/campaign-scene.css	1-510	CSS-Parser	5af5520490cb204c06c567eca2a3a836055b384a2980052d3e385fa7eee7dc0c	-
web/campaign-storefront.js	1-245	JS-Syntax	645e61d20e020dcee92040228e28892f5ce2fc2bad4171a8a279610408ae8b6d	-
web/campaign-templates.js	1-314	JS-Syntax	0f64e231416f510adcd836d24826003f1eb44a485a8218bd368a037cd90e471a	-
web/campaign-theme-panel.js	1-59	JS-Syntax	6938c5738bf0b21ec85dcac8d2c34445c9df2cd30ed1045677f12a004a934b0b	-
web/campaign-themes.js	1-42	JS-Syntax	b993bc5e5aeabe1ba41f7f7014b0b6dd05f6a3ae1dece9a8d5fddc9acddcbeb2	-
web/creator-advertising.css	1-9	CSS-Parser	a01ba922cc912edd1cb7b7442b9a6be4a8b8eed849a2193c965ec3e33dacf8a2	-
web/creator-advertising.js	1-138	JS-Syntax	65b61bdaa524afca8dbed8ec1bb714865d716008d6f74a8cedfa520f10981317	-
web/creator-draft-merge.js	1-51	JS-Syntax	31d7e9b08f50cf88185b5eacff286ad804a3827196b81c9c2694062cda92bd44	-
web/creator-landing.css	1-30	CSS-Parser	776a7ba457838c422cc9ca4f3b0bbb71e680889d4c5dd36bbec50876a072caa4	-
web/creator-landing.html	1-61	HTML-Parser	335d681ac42a079c1020dd7c08e3aa977ea99d613bfa07883a5da745e56fd012	-
web/creator-landing.js	1-738	JS-Syntax	065d5e6f343b9d9c309b6be4cb1465a8462cb2f84c313b2eccc26bbe5ffb9b23	-
web/creator-local-preview.js	1-66	JS-Syntax	7c3cf66b0be003408a63bcee473355ba5d959c09bf7d7c5f5597c1869350d73f	-
web/creator-timeline-ads.js	1-143	JS-Syntax	778e9d2b33925ea3ce5bef229f7781c8cb6eafe63eeda73c5cffcb08ee0b50a2	-
web/details-reload-worker.js	1-78	JS-Syntax	1d9edb5c0f79c1eb1d1bd71f2a05100d9b7f66f0b97d5d3e75bfcc333ca204fe	-
web/flutter_bootstrap.js	1-29	JS-Vorlage	d05d7442de8f97de6dfc892a14be64a9353c34f01ac95e0182b60a68bcdf4092	-
web/ghost-return.html	1-3	HTML-Parser	187d16b07cd571c0356fa9427506a3ffbd00385ddb12100addf0177f6c4a970e	-
web/ghost-return.js	1-30	JS-Syntax	54f84217f6a22bee5cd0ec572976c6a7f9139f2845f6eef8dc4d1651b050a4d6	-
web/guest-discovery-start.js	1-4645	JS-Syntax	1981a53488cc9dc68f167f3ca888866d32d80df8479aee40f06c89fa54de4e13	-
web/guest-discovery-worker.js	1-1099	JS-Syntax	d7b475452cbc4567dce1a3473f4111941f9d427e71c11e786518f7a11c45bf92	-
web/guest-landing-flags.LICENSE.txt	1-21	Textkontrolle	8f1195d55a2fd315a07d812328470ca9ba2abb78c8d317ff19619d5125e00cea	-
web/guest-landing.css	1-45	CSS-Parser	02567c33f210a1de9a7348ebecf3b7e5d27020f3cd998bae4a27b1d32abb6813	-
web/guest-landing.js	1-112	JS-Syntax	4ba8936ea3e8cd59fb9444dffa4808635a79f63c789dea0c381ba3d46d2d68fd	-
web/guest-share.html	1-59	HTML-Parser	82b7ee3db2136c131d8236c0dd286c71b261a91da44d2056715df14bfcc63a2b	-
web/hero-first-paint.js	1-1	JS-Syntax	254f377443b1246c0a5716918f8a931e3bfb51e31040b011a5a5b383528c5da7	-
web/hero-media-start.js	1-422	JS-Syntax	988927bd0d98fa330107b1f48c8dde7dacf41fcdcb956cbdcb33080234a996fa	-
web/hero-media-worker.js	1-1058	JS-Syntax	f574f5c187f03e9f02a6eb4e8a2374210665af3a34060b9d5a111960d9cb88ab	-
web/hero-sound.js	1-124	JS-Syntax	1924a6d43f2a47477e2eb1968ba87f3df38801f00cdc171df2a95250c9777815	-
web/home-video.js	1-150	JS-Syntax	66130ce8e2ca50d58cf916192af568754bf2b2bcc8445f4aeb0da434a84cbd52	-
web/impressum.html	1-26	HTML-Parser	4671fbc32b00ff6993168add0c1c9567a56fa9249b4804e6d399abb62d0d0831	-
web/imprint.html	1-26	HTML-Parser	4671fbc32b00ff6993168add0c1c9567a56fa9249b4804e6d399abb62d0d0831	-
web/index.html	1-2001	HTML-Parser	d25bd0bccefc12328fd7e6dc816de4aa08cee142bcc92f3a52d982b9d30a3fab	-
web/kampagnen-admin.html	1-326	HTML-Parser	583209aac061ab22899a5e8d5d1cc9d5ecd728367f82fcb8f269e7d773cdb7c0	-
web/kasse.html	1-43	HTML-Parser	89a4afeb3be0a0b5f2d4c1b5694fb12386d3623797e0f89620e35d091751dab5	-
web/landing.html	1-75	HTML-Parser	615246b2203a7761b298dfca2a68f92ee5755f3107fb1600a33412252325f147	-
web/manifest.json	1-35	JSON	9a063924f30b025a84b56f179774b14e50220049322bd73cbf725b613dec859d	-
web/marketing.html	1-13	HTML-Parser	e6d2372f5adb73549a58dfe2498823bab6952d603a3bee82fd4305fec4540374	-
web/owner-avatar-connection.js	1-201	JS-Syntax	38ebd6b55e0910adbbe785933fb0569b7e7d301917f38df0bf13989e2bbaff2a	-
web/owner-avatar-worker.js	1-555	JS-Syntax	c991d74d1bd0bf9f09880e9a9a2feaa2e0808de9743f88504fcd2e9d5d192ad5	-
web/owner-hero-start.js	1-602	JS-Syntax	46b4e78e6cd59d1b2c558d748ddc2d59d479e90c91bf25e3916c500e3b17f885	-
web/owner-menu.html	1-15	HTML-Parser	32152e8fae2f9d4e23ad7974f36f1e16bc5ec077c8a6acd89a39b1f1dcf61bee	-
web/owner-navigation.css	1-96	CSS-Parser	32bcd7149a6f5df99c1aaede3e4cd45844035dcaaa8955e0c38002df25ec7511	-
web/owner-navigation.js	1-63	JS-Syntax	2be94d3314824bc2aa8182015e4b3402f058acdf3ea42191a1ee7a45f2985a07	-
web/owner-video-poster.js	1-24	JS-Syntax	9c23253dfa9aa4f2492f03597a5a7bc061b78fce6f6c37304ab79204a1267298	-
web/premium-checkout.html	1-35	HTML-Parser	e4c8251eff6ddfdaf95382f6bef7c219ff190eed8f91b95176de06293cb26376	-
web/privacy.html	1-34	HTML-Parser	c97e5df39b41d74313159b4b8afc3345395491624fb479092493167cdf1b6c08	-
web/private-chat-start.js	1-367	JS-Syntax	8cb1e2083f19304d2dd877c99c0c3a063d1b5536b3f24113231322a3803cbf49	-
web/private-chat-worker.js	1-162	JS-Syntax	a6b9c6b1678edb5ce3d0012a896714168f2322d84a87d918f6c913b9a32ac4b6	-
web/private-gallery-authorization.js	1-306	JS-Syntax	61cc485a8bbe0e4e75c9c60eb7141b2318ebf93ceccdb5b9b4148a800304f3c4	-
web/private-gallery-cache.js	1-1208	JS-Syntax	e9dd4899accf05b219d080b5121cfec9eba64e2fd06fa1f875d9d70c46a185e4	-
web/private-gallery-start.js	1-1273	JS-Syntax	2a1e77d0e330fad4a371605f04f05d137fdc3572d7cf609b5e4fd8d3a112d45b	-
web/profile-heif.js	1-27	JS-Syntax	273da006cc7ca212de89f1a4fa5f2deaa69dc1dbde2dfc383723854ebbeebdaa	-
web/profile-video-cut.js	1-55	JS-Syntax	c5005258c00a95fbb9263087af22eea16b951ad7bff2bdbdd3651d9582976812	-
web/promotion-client.js	1-161	JS-Syntax	d99aa5b058fc96b596ec96c17503f3eca7386b5c0be0d970753401fef8163247	-
web/promotion-entry.js	1-28	JS-Syntax	964fe9eeab99079bfabacda53de8a9ee20890602fbae5291a320c67f391d9fe3	-
web/promotion-page.js	1-477	JS-Syntax	ebc6dfc12b8c9c82c09edadd8c9528b36a1bc889b3a007f637a2b7babc01a7b5	-
web/promotion.css	1-1	CSS-Parser	6316321accc4c4eea4f9c090c2296ee4cd7e4149cd5a6871acac945bb2d1c016	-
web/promotion.html	1-1	HTML-Parser	d2b9c644f87dd7a5a62d51fb184fa4658dd3685cb24ba30ba4af2275db180c63	-
web/retire-flutter-worker.js	1-4	JS-Syntax	df1800d9664520b58195981c2612cef8c718a16ccb8cad3287259c806799f74f	-
web/stripe_success.html	1-60	HTML-Parser	c37c512ab57e3ac9eb114c592a2b3d1efb55b5598a7e3c0eb6e6b503d07d7047	-
web/stt_recorder.js	1-94	JS-Syntax	84f6035ed7408dd7743c0719666bb2ccd0dad01801f33fafc84b9ffb7ab32d33	-
web/support.html	1-13	HTML-Parser	80beb610542c07200d101328a46dee67c3be50d0f86a7d405d4f6e0502c61203	-
web/terms.html	1-71	HTML-Parser	87609b4382f63e8cb0eea63c0db78573180586e70260b597315da2babc2ecea9	-
web/vendor/heic-to-1.6.7/COPYING	1-674	Textkontrolle	3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986	-
web/vendor/heic-to-1.6.7/LICENSE	1-177	Textkontrolle	dbd7222d8026e5d6ca6991d1e6a205de927f300840433c2e90a60644a9980c75	-
web/vendor/heic-to-1.6.7/NOTICE.txt	1-7	Textkontrolle	245043c42f35046d6331ffb37e9e6c7dbafc26635a639e935fb7249af9e3dee8	-
web/vendor/heic-to-1.6.7/heic-to.js	1-1	JS-Syntax	e0a515585872c319c601c33551925c9d5fee31746caf0311291ed7e6364c592c	-
web/vertrag.html	1-88	HTML-Parser	d1b7e0ef1c7fd135f6788676da64e70a9581089c6dde3fcb936a9e9ca7cd0091	-
web/vertrag.js	1-117	JS-Syntax	f8f071c75a74b5d6bfd881e72233c773266885c612fddc2c6bd20c299761d708	-
windows/.gitignore	1-17	Textkontrolle	96345475f1a3c66bd32d28178fba151ab1506b35b1f7857b8f7651863093ea11	-
windows/CMakeLists.txt	1-108	Textkontrolle	634071a180fde60f5bf0032021006aed4bca3116aeadd502faf7b3ef4a810ce9	-
windows/flutter/CMakeLists.txt	1-109	Textkontrolle	1fe418971b6f41bb35ceb3d64113a835f3f6f171ecaa707bf232492b57a588d6	-
windows/flutter/generated_plugin_registrant.cc	1-59	Textkontrolle	c847c02efc8057152d34686d66b73df7e991d1b5b5a7c12319da563ec67fcb4f	-
windows/flutter/generated_plugin_registrant.h	1-15	Textkontrolle	dbc11635d7b1ba1887adf40df5b83d634e9c3ab0bee34510c71528bb4d73602a	-
windows/flutter/generated_plugins.cmake	1-40	Textkontrolle	62b1d81eb8c22527af74a9e49a729d2ac2bace0e1c528d20e954b41a918bc7c6	-
windows/runner/CMakeLists.txt	1-40	Textkontrolle	34119ec122e36940235ef4bc245fcfb43b6960ed443e28af1a8d833a81209b9e	-
windows/runner/Runner.rc	1-121	Textkontrolle	6335bdd68f7882d52e360754f12c11187657bae9659aea32db68570dd8f18d3d	-
windows/runner/flutter_window.cpp	1-71	Textkontrolle	dd185884c0b5301d400b58f12ebb36b1c8b326531597e531b40e44a6eeb0e943	-
windows/runner/flutter_window.h	1-33	Textkontrolle	38e0fcd3a0b83895852ec295cb70d90179c0dcd40d58f065eb5232a4ecd84898	-
windows/runner/main.cpp	1-43	Textkontrolle	8243ac30d6d114118cc29fa6491ab7b79239b429b204db39c58aa534bb2960d8	-
windows/runner/resource.h	1-16	Textkontrolle	1fa98588b04561590ba1cf0521ab86a9db4a878312f21c9d5861d965ddd8d1ae	-
windows/runner/runner.exe.manifest	1-14	XML	825d243e9fa1542619909c1b72d09b3ed7c1f3b225bb8367c125835e5dc3f8aa	-
windows/runner/utils.cpp	1-65	Textkontrolle	dc2ee94d43116f959a4abd42557f71d07acc631abbffe03b11489dbeed35bedb	-
windows/runner/utils.h	1-19	Textkontrolle	95a7f7dddb832997cefa937a96f89472332277e75734a5de553610760b744b03	-
windows/runner/win32_window.cpp	1-288	Textkontrolle	9065f31ccf746cf8b390121f958f9e959033af864aed779597066625ed56bc36	-
windows/runner/win32_window.h	1-102	Textkontrolle	7dd03746b19dcf3542829b2f6e8ed40a2714ce5f2cb3b0e23f0118a2fcf62d62	-
worker_clean/Procfile	1-8	Textkontrolle	09ecd94fbe68091fca83d1566863c89c2b8cd21d3cedb2b70d48c4e73e8cc70b	-
worker_clean/app.py	1-129	Python-AST	25907f2dec280af1751b0baaccec7f8e1533749fac17b06d05fc4309a36f2c73	-
worker_clean/requirements.txt	1-10	Textkontrolle	c53b15863f2786d483b15b0ee0847aebe02cacb966996d3be67f3f7187e27f39	-
~~~

## Alle Dart-Warnungen

~~~text
lib/screens/avatar_chat_screen.dart:258:11   UNUSED_FIELD
lib/screens/avatar_chat_screen.dart:259:11   UNUSED_FIELD
lib/screens/avatar_chat_screen.dart:260:8   UNUSED_FIELD
lib/screens/avatar_chat_screen.dart:321:13   UNUSED_FIELD
lib/screens/avatar_chat_screen.dart:3615:16   UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4419:16   UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4452:11   UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4471:11   UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4481:11   UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4501:8   UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4544:10   UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4563:8   UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4573:11   UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:4604:16   UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:5076:16   UNUSED_ELEMENT
lib/screens/avatar_chat_screen.dart:5888:15   INVALID_USE_OF_PROTECTED_MEMBER
lib/screens/legal_page_screen.dart:27:10   UNUSED_ELEMENT
lib/screens/playlist_timeline_screen.dart:2428:7   UNUSED_ELEMENT
lib/screens/playlist_timeline_screen.dart:2481:7   UNUSED_ELEMENT
lib/screens/playlist_timeline_screen.dart:2532:7   UNUSED_ELEMENT
lib/screens/playlist_timeline_screen.dart:2641:7   UNUSED_ELEMENT
lib/screens/playlist_timeline_screen.dart:36:14   UNUSED_FIELD
lib/screens/transactions_screen.dart:795:10   UNUSED_ELEMENT
lib/screens/transactions_screen.dart:803:8   UNUSED_ELEMENT
lib/screens/transactions_screen.dart:839:16   UNUSED_ELEMENT
lib/services/lipsync/streaming_strategy.dart:16:34   EXPERIMENTAL_MEMBER_USE
lib/services/lipsync/streaming_strategy.dart:45:10   EXPERIMENTAL_MEMBER_USE
lib/services/lipsync/streaming_strategy.dart:48:14   EXPERIMENTAL_MEMBER_USE
lib/services/lipsync/streaming_strategy.dart:85:12   EXPERIMENTAL_MEMBER_USE
lib/widgets/avatar_overlay.dart:62:11   UNUSED_LOCAL_VARIABLE
lib/widgets/avatar_social/avatar_social_menu.dart:168:8   UNUSED_ELEMENT
lib/widgets/avatar_social/avatar_social_menu.dart:201:8   UNUSED_ELEMENT
lib/widgets/avatar_social/avatar_social_menu.dart:211:8   UNUSED_ELEMENT
lib/widgets/avatar_social/instagram.dart:32:14   UNUSED_ELEMENT
lib/widgets/avatar_social/instagram.dart:71:49   DEAD_CODE
lib/widgets/avatar_social/instagram.dart:71:52   DEAD_NULL_AWARE_EXPRESSION
lib/widgets/avatar_social/linkedin.dart:61:8   UNUSED_ELEMENT
lib/widgets/avatar_social/tiktok.dart:107:14   UNUSED_ELEMENT
lib/widgets/avatar_social/tiktok.dart:122:33   UNUSED_ELEMENT
lib/widgets/avatar_social/tiktok.dart:162:7   UNUSED_ELEMENT
lib/widgets/media/timeline_media_slider.dart:365:10   UNUSED_ELEMENT
test/support/media_gallery_actions_emulator_app.dart:72:66   UNNECESSARY_NON_NULL_ASSERTION
~~~

## Deklarationen der Haupt-Functions

1.609 gefundene Deklarationszeilen mit Symbolnamen aus 149 Dateien unter `functions/src`. Gefiltert wurden am Zeilenanfang stehende Funktionen, Klassen, Typen, Schnittstellen, Konstanten und Variablen. Re-Exporte wie `mediaCheckout_old.ts`, Methoden innerhalb einer Klasse und dynamische Handler lassen sich so nicht vollständig zählen. Die Datei- und Parserprüfung schließt sie mit ein.

~~~text
functions/src/accountErasure.ts
  17 type Ref
  18 type Query
  19 const jobs
  20 async function enqueue
  41 const manageAccountErasure
  68 const onHauauAccountDeleted
  73 async function deleteMatches
  78 async function clearReactions
  95 async function retainTextPage
  156 async function clearAvatarActivities
  229 const retireProfileImage
  255 async function reconcileProfileUploads
  293 const documentImportSeconds
  294 async function runAccountDocumentImport
  315 async function eraseAdVisitPage
  335 async function finishAccount
  379 const processAccountErasure
functions/src/adConnectionVerification.ts
  4 type Channel
  5 type Params
  6 type Get
  7 const failed
  8 function field
  12 const digits
  13 function timezone
  19 function platformReader
  36 async function hasInstagram
  49 async function metaConfig
  73 async function tiktokConfig
  107 async function verifyAdConnection
functions/src/adConnections.ts
  9 type Channel
  10 interface BaseConnection
  17 interface MetaConnection
  24 interface TikTokConnection
  31 type Connection
  32 type VerifiedAdConfig
  33 type Stored
  35 interface AdTokenVault
  40 const ref
  41 const missing
  43 const conflict
  44 let secretClient
  45 function vault
  86 const summary
  87 async function getAutomaticRevision
  93 function getAutomaticConnection
  94 function getAutomaticConnection
  95 function getAutomaticConnection
  96 async function getAutomaticConnection
  104 async function saveAdConnection
  144 const manageAdConnections
functions/src/adPlatforms.ts
  10 type Channel
  11 type AdAccount
  12 let client
  15 async function loadAdAccount
  39 async function request
  46 async function meta
  52 async function tiktok
  59 async function readAd
  76 async function creativeVersion
  137 async function changeAdState
  142 async function adMetrics
functions/src/adProvisionTypes.ts
  1 interface AdAsset
  9 type MetaPlacement
  10 type BookingChannel
  12 function bookingChannels
  17 function bookingProvider
  21 interface AdPlan
  35 class RejectedAdWrite
  36 type ProvisionStep
functions/src/audioWaveform.ts
  12 function canUpdate
  18 async function applyAudioThumbnail
  29 async function createAudioWaveform
functions/src/avatarAccess.ts
  13 type Doc
  14 type Tx
  15 const derive
  16 const denied
  17 const invalid
  18 const time
  19 function memberRef
  22 function normalizeAvatarName
  25 function privateNames
  30 async function assertActiveOwner
  36 async function assertCanParticipate
  47 function hasCurrentGrant
  51 async function assertAvatarViewer
  60 async function changeMemberBlock
  68 const socialProviders
  71 function socialLink
  97 async function socialLinks
  113 function label
  116 function hasProfilePhoto
  122 function guestGalleryCandidate
  132 function allowsPasswordlessAvatarAccess
  136 function guestGalleryName
  143 function visibleMedia
  162 function selectedMedium
  170 const videoRoots
  171 function videoRoot
  192 async function privateSearch
  220 const indexPrivateAvatarNames
  238 const avatarAccess
functions/src/avatarBundleEditor.ts
  8 type Row
  9 type Snapshot
  10 type Entry
  11 const stamp
  12 const unavailable
  13 const invalid
  14 const ownerOnly
  15 const rightsStatement
  16 const scope
  22 function assertOwner
  26 function memberRights
  31 function catalogFile
  45 const getAvatarBundleEditor
  94 function inputItems
  107 function bundleTerms
  117 const setAvatarBundle
functions/src/avatarBundleLimits.ts
  2 const maxBundleFiles
functions/src/avatarBundleOffers.ts
  12 const unavailable
  13 const bundleReceipt
  16 async function readAvatarBundle
  39 async function listAvatarBundles
functions/src/avatarChat.ts
  20 const removeChatMessageMemory
  89 async function confirmChatSpeech
  107 const avatarChat
functions/src/avatarCommunity.ts
  9 function commentKey
  13 type CommunityInput
  20 function discussionScope
  26 async function changeCommunity
  121 const avatarCommunity
functions/src/avatarDeletion.ts
  13 async function protectPurchases
  116 async function legacyOwnership
  138 async function checkLegacyAvatars
  152 async function protectAccountPurchases
  163 async function checkPendingOrders
  171 async function assertDeletableAccount
  189 const prepareAccountDeletion
  220 async function removeMemory
  235 const deleteOwnedAvatar
  248 async function removeChatMemory
  253 async function eraseOwnedAvatar
  355 async function releaseAvatarFiles
functions/src/avatarFavoriteMembers.ts
  4 type Doc
  5 type Tx
  9 function projectFavoriteMember
  31 async function advanceFavoriteMembers
  66 const indexAvatarFavoriteMembers
functions/src/avatarHttpAccess.ts
  5 async function verifiedToken
  12 async function authorizedMaintenance
  26 async function verifiedCaller
  33 async function authorizeAvatar
functions/src/avatarMediaRevocation.ts
  10 type Doc
  11 type Ref
  12 type Tx
  13 type Row
  14 type Change
  15 const collections
  16 const pageSize
  17 const linkFields
  18 const profileFields
  20 const lists
  21 const jobRef
  22 const status
  23 const tokens
  25 function downloadUrl
  35 async function repairDownloadUrl
  47 async function bounded
  53 function managedLink
  69 async function plan
  154 async function stageRevocation
  165 async function applyChange
  190 async function finishRevocation
  223 const resumeAvatarMediaRevocation
functions/src/avatarMemoryFiles.ts
  11 type Settings
  12 const maxCharacters
  13 const maxChunks
  15 function importSettings
  30 function oversized
  36 function fileChunks
  67 function owned
  73 function urls
  78 function profilePath
  82 function selected
  87 function profileVersion
  94 function profileBytes
  115 async function saveProfile
  159 function filePath
  168 type Revision
  169 type RetiredRevision
  170 const batchSize
  171 const leaseMs
  173 function embeddingConfiguration
  178 async function indexFile
  310 async function revokeFile
  423 const manageAvatarMemoryFiles
functions/src/avatarModeration.ts
  11 const denied
  15 async function removeReporters
  21 async function finishReportDeletion
  31 function legacyDigestMatches
  35 async function legacyAuthor
  42 async function removeFanActivity
  52 const moderateAvatar
  163 const resolveReportedAuthor
functions/src/avatarProfileFacts.ts
  1 const avatarFavoriteTopics
  4 function avatarProfileFacts
functions/src/avatarProfileIndex.ts
  5 const vectorId
  7 const syncAvatarProfileKnowledge
functions/src/avatarPublication.ts
  4 type Doc
  7 function isLiveAvatar
  12 function activeChatDeadline
  16 async function privateChatDeadline
  23 async function privateChatDeadlines
functions/src/avatarTraining.ts
  19 const stamp
  20 const voiceCloneCredits
  21 const dynamicsCredits
  22 const voiceConsentVersion
  23 const dynamicsUrl
  24 const dispatchLeaseMs
  25 const dispatchTimeoutMs
  26 const trainingExpiryMs
  27 type Order
  28 type Ref
  29 type Service
  30 const freeFlag
  31 const status
  35 function mediaPath
  43 function slot
  51 async function assertTrainingIdle
  61 async function clearTrainingContent
  74 async function removeOwnedClone
  86 async function locateUnconfirmed
  119 const retireAvatarVoices
  153 async function requireVoicePremium
  159 async function isLegacyClone
  172 async function verifyLiveVoice
  183 function selectedSample
  190 function sampleDigest
  197 const removePrivateVoiceSample
  258 async function releaseRefundedRecording
  290 const cleanupPrivateVoiceSample
  309 function voiceSelection
  317 async function recordingBytes
  342 async function answerVersion
  357 async function finish
  476 async function dispatchDynamics
  488 function stalledDynamicsDispatch
  498 async function recoverDynamicsDispatch
  526 async function reconcileTraining
  538 const generateAvatarTraining
functions/src/campaignAdBooking.ts
  17 type Doc
  18 type Snap
  19 type SwitchAd
  20 const minutes
  21 const del
  22 const adJobs
  24 async function checkedAdItems
  31 async function readCampaignClip
  68 function requireLease
  74 function provisionJournal
  102 async function verifyFunding
  140 async function pinnedAccounts
  147 async function prepareClips
  171 async function supply
  209 function bookedChannels
  213 async function stopBooked
  230 async function approved
  243 const withdrawal
  245 function freezeBooking
  254 async function continueBooking
  271 async function claimActivation
  285 async function activateChannel
  316 async function confirmSubmission
  328 async function stopIfWithdrawn
  344 async function reviewAutomaticBooking
  360 async function finishWindow
  393 async function processJob
  436 async function runAdJob
functions/src/campaignAdMedia.ts
  16 const exec
  17 const width
  18 const escapeText
  19 const shorten
  21 async function ownedCover
  37 function titleCard
  50 async function renderAdVideo
  75 async function adAsset
  105 async function releaseAdAssets
functions/src/campaignApplications.ts
  7 const requests
  8 const refFor
  9 function requestItem
  16 async function applyForCampaign
  31 async function openApplications
  40 function inviteApplicants
  46 async function listApplications
  54 async function withdrawApplication
  64 async function participation
functions/src/campaignArtistIndex.ts
  9 const db
  10 const directory
  11 const coverage
  12 const idField
  13 const increment
  14 const options
  15 const folders
  16 const hash
  17 const fold
  18 const words
  19 const eligible
  20 function avatarRow
  29 async function projectTags
  44 function loginMillis
  48 async function projectArtist
  68 async function projectArtistMedium
  78 const changed
  83 async function projectArtistFavorites
  123 let coverageStarted
  124 const syncCampaignArtist
  132 function syncFolder
  137 const syncCampaignArtistImages
  138 const syncCampaignArtistVideos
  139 const syncCampaignArtistAudios
  140 const syncCampaignArtistDocuments
  141 const syncCampaignArtistUser
  160 async function projectPage
  166 const stages
  167 async function advanceArtistIndex
  184 const buildCampaignArtistIndex
  187 async function startCampaignArtistIndex
  195 const prefixFields
  196 type Field
  197 const natural
  198 function prefixEnd
  206 async function artistPage
  249 const artistIndex
functions/src/campaignCart.ts
  38 const db
  39 const fail
  40 const expiredCheckout
  41 function reviewedCart
  48 const cartRef
  49 const userRef
  50 const usesRetiredCurrency
  51 const mailHash
  52 const validKey
  53 type Method
  54 type BundleLine
  55 type Line
  57 type Cart
  65 function creditPlan
  85 async function receiptFor
  88 async function purchaseFor
  93 async function recentPurchase
  107 type RecentPurchase
  108 function requireConfirmed
  120 function checkoutBase
  125 async function mayResumeUnlicensedCart
  137 type BasketControl
  138 function basketQuote
  146 async function startCampaignCart
  507 function recordSale
  512 function grant
  539 async function updateCartMusicRefund
  570 async function settleCampaignCart
  786 async function claimCart
  822 async function reconcileBuyerCart
  854 async function reconcileKnownCartSession
  864 const campaignMediaCheckout
functions/src/campaignCartAmounts.ts
  2 function splitCartAmount
  13 function euroProcessingCents
  18 const processingDescription
functions/src/campaignCartMediaTax.ts
  6 type CartProduct
  7 type TaxLineBinding
  8 const mismatch
  10 function stripeItems
  15 async function bindCartTaxLines
  32 async function cartMusicQuotes
functions/src/campaignCatalog.ts
  7 const rootEmail
  8 const roles
  10 function isPrincipalAddress
  14 async function campaignRole
  30 async function appointAdmin
  39 const types
  40 const clean
  42 async function catalogPage
functions/src/campaignDelivery.ts
  20 const paidPromotion
  82 async function provider
  135 async function deliver
  168 type Snapshot
  169 const stopOptions
  170 const lostSource
  173 async function checkSellerBookings
  183 function mediaWithdrawal
  195 const campaignWithdrawal
  227 const processPromotionCampaigns
  234 async function checkLateActivations
  253 async function reconcileOffers
  268 async function reviewBookings
  287 const startCampaignAdBooking
  291 const retryCampaignAdBookings
functions/src/campaignDiscovery.ts
  11 const kinds
  12 const words
  13 const fold
  14 async function avatarSearch
  36 async function myAvatars
  42 async function avatarMedia
  62 async function availablePool
  72 const bookmarks
  73 async function savedMedia
  80 async function bookmark
  91 function rankedOwners
  101 const suggestCampaignCandidates
functions/src/campaignDownloads.ts
  7 const chunkSize
  8 const invalid
  9 type Download
  10 async function campaignFile
  125 const campaignMediaDownload
functions/src/campaignInvitationChanges.ts
  6 const source
  7 const options
  8 const owners
  9 const inbox
  13 const notifyCampaignInvitationChange
  45 const notifyCampaignConsentChange
functions/src/campaignInvoices.ts
  5 type CheckoutDocument
  6 type OrderLine
  9 const documentExpansions
  11 function sessionDocument
  24 function bySeller
  34 function invoiceOptions
  52 async function prepareSellerInvoices
functions/src/campaignOffers.ts
  13 const campaigns
  14 const stamp
  15 const problem
  16 function campaignRef
  20 function landingLook
  52 function design
  65 async function createOffer
  156 async function inviteMore
  185 async function currentItems
  206 function isEditorialCampaign
  209 function isLandingLive
  223 function mayPreview
  231 async function campaignAccess
  240 function summary
  247 function ownerInvitation
  256 async function consent
functions/src/campaignPayments.ts
  18 const sponsors
  19 const orders
  20 const baseUrl
  22 async function bookableChat
  27 async function sponsorOffer
  41 async function availableChat
  50 async function retireChatSponsors
  57 async function retireSponsor
  96 async function checkActiveSponsors
  111 async function promotionCheckout
  185 async function promotionResult
  207 async function sponsorDetails
  224 async function confirmPromotionReturn
  240 async function notifyOwnerRefund
  250 async function refundPayment
  272 async function settlePromotion
  336 async function advanceCampaign
  369 async function expireOffer
  390 async function reconcilePromotionRefunds
  398 async function chatSponsor
functions/src/campaignPrices.ts
  4 function preparedAudioPrice
  11 const defaultPrices
  21 type Prices
  22 const priceRef
  24 const discountCents
  27 function integer
  34 function validatePrices
  57 async function prices
  66 async function setPrices
functions/src/campaignSeats.ts
  7 const reservationDay
  8 const campaignGenres
  9 type State
  10 interface Seat
  11 interface Candidate
  13 const initialSeat
  14 const isRound
  15 const seatsOf
  16 const candidatesOf
  17 const poolKey
  18 const poolCollection
  19 const seatError
  21 function capacity
  25 function randomPreset
  29 function mySeat
  30 function occupy
  37 function validatePositions
  53 function ownerQuote
  59 function invitationMedia
  65 function occupyPositions
  88 function confirmedLineup
  100 function poolEntries
  105 function writePool
  113 async function invitationRecipients
  119 function writeSeats
  159 async function updatePoolChoice
functions/src/campaignTestCheckout.ts
  8 const invalid
  9 type Item
  12 async function campaignTestCheckout
functions/src/campaignTranslation.ts
  8 const landingLocales
  9 const isLandingLocale
  10 const targets
  12 async function translateLanding
functions/src/cardSetup.ts
  5 async function startCardSetup
functions/src/centWallet.ts
  3 const fields
  4 type Field
  5 type Profile
  7 function walletAmount
  19 async function normalizeWallet
  31 function walletChanges
functions/src/chatAdProvider.ts
  3 const origin
  5 class AgentAdsBidError
  11 async function post
  21 interface BidContext
  28 async function reserveChatAd
  61 async function reportDisplayedChatAd
functions/src/chatAds.ts
  8 const months
  9 const turnPattern
  10 const periodPattern
  12 const chatAdPlacement
  79 async function chatAdReport
  93 async function reconcileChatAdReport
functions/src/chatCapabilities.ts
  1 const liveVoiceChat
functions/src/chatTurn.ts
  9 type SpeechStatus
  11 class TurnError
  17 const leaseMs
  19 async function beginChatTurn
functions/src/circles.ts
  21 type Tx
  22 type Doc
  23 type Ref
  24 type Post
  25 type PublishedPost
  26 const denied
  27 const changed
  28 const invalid
  29 const points
  30 function draftPosts
  45 function checkLegacyAudio
  53 async function source
  71 async function postCover
  92 async function publicationDurations
  116 async function manage
  153 function membership
  154 function circleListing
  165 async function fanListing
  187 async function fanPostAccess
  198 async function circleCreative
  209 function checkedCircle
  217 async function availableCircleChat
  247 async function chatMembership
  258 async function requireCircleChat
  266 async function playbackUrl
  282 async function participate
  350 const circleAction
  400 async function ghostOffer
functions/src/commentNames.ts
  3 type Doc
  4 type Ref
  5 type Tx
  7 function commentName
  13 function originalTarget
  21 async function resolveCommentNames
functions/src/config.ts
  6 interface AppConfig
  15 function activeProjectId
  24 async function loadConfig
  42 let cachedConfig
  44 async function getConfig
functions/src/creatorAdvertising.ts
  8 const channels
  9 type Snap
  10 function matchesAdPage
  14 function ownPublishedPage
  19 function tariffFor
  25 async function creatorAdStatus
  42 async function revisionForBooking
  52 async function reserveCreatorAd
functions/src/creatorLandingPages.ts
  12 type Tx
  13 type Doc
  14 type Item
  15 type Slot
  16 const drafts
  17 const master
  18 const revisionConflict
  19 const denied
  21 function masterCopy
  26 function publishedDesign
  30 async function ownAvatar
  36 function ownRows
  46 function refFields
  49 type FileQuestions
  50 function faqSignature
  53 async function ownerMediaRow
  63 async function creatorPages
  76 async function creatorMedia
  98 async function readDraft
  104 async function creatorDraft
  123 async function saveCreatorDraft
  152 async function publishCreator
  181 async function creatorPreviewTranslation
functions/src/creditGifts.ts
  7 const walletOperations
  10 async function grantCreditGift
functions/src/creditPayout.ts
  7 type Request
  8 type Plan
  12 const refused
  16 async function findLegacyTransfer
  35 async function payConfirmedCredits
functions/src/creditSubscriptions.ts
  11 const plans
  12 type Plan
  13 type Order
  14 const stamp
  15 const subscriptionType
  16 const refFor
  17 const idOf
  18 const invalid
  19 const isPlan
  21 async function getOrder
  27 async function verifyOrderCustomer
  36 function bookedInvoice
  43 async function release
  50 async function checkout
  67 function verifySubscription
  78 async function manageCreditPlan
  132 async function settleCreditSubscriptionInvoice
functions/src/directChargeAccount.ts
  4 function isDirectChargeAccount
  9 function isDirectChargeProfile
  14 function sellerAccountStatus
  20 function hasFullDashboard
  24 async function sellerDashboardUrl
  29 function sellerDisconnectAction
  33 async function disconnectConnectedAccount
functions/src/factReview.ts
  7 const region
  8 const reviewStatuses
  9 const factFields
  12 function factItem
  21 function documentId
  28 async function activeOwner
  37 async function requireAvatarOwner
  42 const listAvatarFacts
  71 const updateAvatarFact
  114 const syncReviewedFact
functions/src/fanVideos.ts
  17 type Tx
  18 type Doc
  19 type Ref
  20 const db
  21 const bucket
  22 const policy
  23 const del
  24 const day
  25 const denied
  26 const invalid
  27 const inRange
  28 const run
  29 const settings
  30 async function fanVideoSettings
  41 async function scope
  51 function owner
  54 function summary
  59 async function browse
  81 const uploadPath
  82 const videoPath
  83 async function erase
  87 async function finish
  142 const fanVideoAction
  202 const expireFanVideos
functions/src/ghostAvatarShare.ts
  9 const tokenPattern
  11 const ghostAvatarShare
functions/src/ghostCash.ts
  19 const db
  20 const orderRef
  21 const failed
  22 const review
  23 const twoWeeks
  24 const taxCodes
  25 const timestamp
  26 function refs
  30 async function finishWithoutPurchase
  44 async function checkExpiredGhostOrders
  65 async function startGhostCash
  128 async function settleGhostCash
  213 const ghostCashCheckout
functions/src/ghostLabels.ts
  15 const db
  16 const config
  17 const labels
  18 const listings
  19 const queue
  20 const invalid
  21 const unavailable
  22 const denied
  23 const nowStamp
  24 const documentOrder
  25 const neutralName
  26 function id
  27 function privateText
  28 async function live
  34 async function source
  71 async function submit
  94 async function manage
  157 async function editionAdvisory
  164 async function catalog
  203 async function cashWhiteLabel
  213 async function redeemWhiteLabel
  253 async function revealGhostLabels
  283 const ghostRelease
  284 const ghostLabelAction
functions/src/ghostMedia.ts
  15 const neutralFormats
  17 const previewFormats
  20 interface GhostAsset
  21 function asset
  28 async function stageGhostMedia
  78 async function ghostSampleUrl
functions/src/ghostWallet.ts
  6 const zeroGhostAmounts
  10 function ghostWallet
  14 const pageSize
  16 function nextPage
  21 function nextCursor
  27 async function syncGhostWallet
  94 const ghostCreditOverview
  102 async function prepareGhostEntry
functions/src/gravityChatAd.ts
  9 const placement
  10 const gravity
  12 function trackingUrl
  21 const gravityChatAd
functions/src/heroPoster.ts
  5 type Video
  9 async function heroPosters
  48 async function privateHeroPoster
functions/src/heroUpload.ts
  16 const run
  18 const byteLimit
  19 const maxMs
  20 const changed
  21 const invalid
  22 const quotaError
  26 async function claimHeroQuotaNotice
  47 function movieDuration
  59 async function convertHeroFile
  89 async function finishPendingHero
  197 const finishHeroMp4
functions/src/imageThumbnail.ts
  8 function thumbnailUrl
  13 async function thumbnailFile
  30 const imageThumbnail
functions/src/index.ts
  106 const corsHandler
  113 const generateLiveVideo
  242 const healthCheck
  272 const testTTS
  349 const tts
  353 async function runCleanerForAvatar
  360 const cleanStorageAndFixDocThumbs
  384 const cleanAllAvatarsNow
  405 async function runBackfillThumbsForAvatar
  416 const backfillThumbsAllAvatars
  438 async function runBackfillAudioThumbsForAvatar
  452 const backfillAudioThumbsAllAvatars
  473 const backfillAudioWaveforms
  501 async function decodePoster
  518 async function createVideoThumbFromFirstFrame
  569 const onMediaObjectDelete
  577 function isMediaCollection
  581 const onMediaCreateSetAvatarImage
  599 const onMediaCreateSetAudioThumb
  625 const onMediaCreateSetImageThumb
  639 const onMediaCreateSetVideoThumb
  651 const onProfileVideoSourceChanged
  662 const onMediaCreateSetDocumentThumb
  682 const fixVideoAspectRatios
  767 const restoreAvatarCovers
  794 const llm
  858 const createTalkingHeadJob
  900 const talkingHeadStatus
  918 const talkingHeadCallback
  955 const processDocument
  1003 const generateAvatarResponse
  1055 const validateRAGSystem
  1091 const onMediaDeleteCleanup
  1109 const onMediaReplacementCleanup
  1118 const reconcileAbandonedGalleryUploads
  1131 const onGalleryUploadCancelled
  1142 const onMediaRevisionJobWrite
  1151 const onTimelineAssetDelete
  1161 const backfillOriginalFileNames
  1211 const backfillVideoDocuments
  1255 const generateMissingVideoThumbs
functions/src/instagram_thumb.ts
  3 const UA
  6 function normalizePermalink
  24 async function fetchText
  37 const instagramThumb
functions/src/invoiceBasis.ts
  3 type Party
  4 type InvoiceBasis
  9 function company
  20 function invoiceBasis
  52 function invoiceXml
functions/src/invoiceGenerator.ts
  9 async function tryDownloadBufferFromStorage
  22 async function getLogoBuffer
  33 async function renderStyledInvoice
  168 async function renderPdf
  200 async function ensurePurchaseInvoice
  249 async function legacyInvoiceUrls
  259 const prepareMediaPurchaseConfirmation
  268 async function assertInvoiceAccess
  274 const ensureInvoiceFiles
  284 const generateInvoice
functions/src/legalDeclarations.ts
  6 const uuid
  7 const invalid
  8 function field
  15 function declarationInput
  29 const dateTime
  32 function declarationReceipt
  50 const submitLegalDeclaration
  71 const manageLegalDeclarations
functions/src/libraryDelivery.ts
  6 const collection
  7 const libraryRef
  9 function libraryPage
  10 async function savedLibraryOriginal
  12 async function registerLibraryOriginal
  57 async function preserveHistoricalCopies
  86 async function libraryClaim
  90 async function resolveLibraryFile
functions/src/linkedin_thumb.ts
  9 const linkedinThumb
functions/src/liveAvatarGeneration.ts
  8 const options
  9 const provider
  10 const secretHeader
  12 function avatarAsset
  29 type Generation
  30 const stamp
  32 function recorded
  40 async function settlementAvatar
  47 function expired
  60 function publishAvatar
  73 async function settleExpired
  90 const createPaidLiveAvatar
  140 const getPaidLiveAvatarStatus
  154 async function finishSubmittedAvatar
  184 async function reconcileLiveAvatarPayments
  263 const releaseStalledLiveAvatarPayments
functions/src/liveSpeech.ts
  13 function speechRoom
  18 async function speechAudio
  26 const deny
  30 async function speechAccess
  97 const authorizeLiveSpeech
functions/src/marketWallet.ts
  10 type Profile
  11 function earnedBalance
  17 function debitWallet
  28 function postSellerFunds
  49 function refundServiceFunds
  59 const mediaMinimumFeeCents
  62 const mediaCommissionBps
  64 function creditSaleUnavailable
  72 function creditSaleCovered
  76 function creditSaleProceeds
  80 function mediaCommission
  84 function bookMediaSale
  143 const consentVersion
  144 const consentText
  145 function digitalConsent
functions/src/mediaBasketAmounts.ts
  4 const precision
  5 type BasketProgress
  6 const initialBasketProgress
  7 type Position
  10 function allocateBasketUnits
  27 function basketGroupFees
functions/src/mediaCardAuthentication.ts
  4 const mediaCardOptions
  12 function declinedMediaReason
  16 type Expected
  20 async function authenticateMediaCheckout
functions/src/mediaCartQuote.ts
  5 type CartPriceQuote
  10 type Item
  11 const lifetime
  12 const quoteError
  14 async function makeCartPriceQuote
functions/src/mediaCheckout.ts
  27 const getMediaStripe
  34 const createMediaCheckoutSession
  49 const verifyMediaCheckoutReturn
  71 async function mayDeliverEarlierSingle
  95 async function settleReturnedSession
  106 async function startMediaCheckout
  193 async function cancelReservedCheckout
  212 const cancelMediaCheckout
  220 const mediaCheckoutWebhook
  266 async function expireMediaCheckout
  273 async function handleMediaPurchaseWebhook
  465 const copyMediaToMoments
functions/src/mediaCheckoutBasket.ts
  17 type StartChild
  18 type Source
  19 type Item
  20 type Group
  21 type Basket
  23 const db
  24 const invalid
  25 const denied
  26 const changed
  27 const key
  28 const digest
  29 const itemKeys
  31 const identifierKeys
  32 function cleanItems
  47 function authorize
  52 function childData
  58 async function groupItems
  99 async function checkoutBasket
functions/src/mediaCheckoutReservation.ts
  15 type StripeClient
  16 type CheckoutOrder
  24 const db
  25 const orderRef
  26 const slotRef
  30 async function openBuyerCheckouts
  42 async function checkExpiredBuyerCheckouts
  75 class PendingCart
  81 async function withCartCheck
  95 async function currentOrder
  127 async function reserveOrder
  145 async function prepareOrder
  164 function params
  182 async function stripeSession
  207 async function markExpired
  239 async function closeOrder
functions/src/mediaCheckoutScope.ts
  6 function sellerCheckoutAccount
  12 async function assertSellerCanCharge
  18 function checkoutScope
  24 function matchesCheckoutScope
functions/src/mediaConnectSettlement.ts
  10 type Ref
  11 type Tx
  12 type TransferAmounts
  13 type Operation
  14 type Job
  16 const jobs
  17 const saleRef
  18 const remove
  20 function connectTransferRef
  23 function connectDestination
  28 async function assertTransferRecipient
  33 function queueConnectSale
  42 function updateSaleStatuses
  53 function settledStatus
  60 class AmbiguousMovement
  62 const adjustmentReviews
  64 async function reserve
  103 async function issue
  160 async function processConnectSale
  213 const settleMediaConnectSale
  219 const retryMediaConnectSales
functions/src/mediaCreditStaging.ts
  6 const collection
  10 function reserveCreditStage
  16 async function requireCreditStage
  26 function queueDeclinedCartCleanup
  33 async function cleanupExpiredCreditStage
  41 const onCreditMediaStageExpired
functions/src/mediaDeletion.ts
  8 const types
  11 const mediaCollections
  13 function storageObjectPath
  44 type MediaOwner
  45 function ids
  50 function referencesDeletedMedia
  64 const sourceFields
  65 function sourcePaths
  71 function ownedPaths
  82 async function inventory
  90 function sourceBasename
  94 function profilePaths
  103 async function fileReferences
  124 async function historicalPurchases
  150 async function releasePrivateRecording
  182 async function cleanupFiles
  349 async function reconcileRestoredOriginal
  394 type MediaFile
  395 type EditFile
  396 function editFile
  431 async function releaseEdits
  489 async function cleanupMediaReplacement
  526 async function reconcileMediaEdits
  557 async function currentOwners
  572 async function cleanupLinks
  600 async function cleanupProfile
  637 async function cleanupDeletedMedia
  669 async function cleanupDeletedAsset
  685 async function cleanupDeletedObject
  707 async function cleanupRevisionJob
  746 function uploadSource
  765 async function uploadedGeneration
  784 async function cleanupCancelledGalleryUpload
  802 const uploadWindow
  806 async function verifyPendingTrack
  849 async function resolveAbandonedGalleryUpload
  937 async function reconcileGalleryUploads
functions/src/mediaDirectAdjustments.ts
  8 type Ref
  9 const idOf
  10 type Source
  12 async function directSource
  29 async function recordSource
  54 type AdjustmentPlan
  58 async function adjustedBasketPlan
  100 type BasketSettled
  101 async function reconcilePaidBasketIfAdjusted
  111 async function reconcileDirectCharge
functions/src/mediaDirectFees.ts
  9 type Tx
  10 const ref
  11 const ticks
  12 const now
  13 const objectId
  15 function roundedSaleFees
  23 function allocatedFeeBreakdown
  30 function allocateCreditCartFees
  35 type FeeInput
  36 type BasketGroup
  37 type GroupLink
  38 const basketRef
  39 async function registerDirectFeeBasket
  53 type FrozenLine
  55 type DirectFeeReservation
  58 type DirectFeeLine
  62 type DirectFeeSettlement
  66 async function reserveDirectFees
  113 async function releaseDirectFees
  118 async function consumeDirectFees
  133 async function refundApplicationFeeTo
  168 async function settleDirectFees
  219 function foreignSaleFees
functions/src/mediaDuplicatePayment.ts
  8 function refundInProgress
  13 async function refundMusicCheckout
  29 async function syncSignedMusicRefund
  58 async function applyDuplicateRefund
  85 async function syncDuplicateRefund
  95 async function refundDuplicate
functions/src/mediaFileRelease.ts
  5 type Version
  6 type Check
  7 type OnRestore
  8 const status
  9 const maxInvocationMs
  11 function attributes
  16 type Backup
  18 async function restore
  65 async function releaseMediaFiles
functions/src/mediaMaintenance.ts
  11 async function mediaDocuments
  16 function sameVersion
  22 async function updateUnchanged
  30 function avatarImageObject
  40 async function repairImageThumbnail
  66 async function publishImageThumbnail
  93 async function restoreSelectedProfileCover
  131 function needsVideoPoster
  141 async function attachVideoPoster
  151 async function repairOriginalName
  166 function historicTrim
  170 function matchesDocumentThumb
  178 function soleDocumentThumb
  200 async function repairDocumentThumbs
  233 function profileVideoUrls
  243 type MissingVideo
  245 async function repairVideoDocuments
functions/src/mediaMoment.ts
  10 interface PurchasedAsset
  19 function purchasedMoment
  29 function sourcePath
  36 function creditSourcePath
  44 const managedOriginal
  45 const missingPaidOriginal
  47 async function copyOnce
  83 const stagedPath
  85 async function stageCheckoutOriginal
  105 async function creditSourceMetadata
  115 async function releaseCheckoutFiles
  120 function buyerCopyPath
  127 function invoicePreviewPath
  135 async function recoverPurchasedCopy
  146 function buyerDownloadUrl
  155 async function discardHistoricalCopy
  183 async function reconcileHistoricalCopies
  201 async function recoverRetiredLink
  248 async function copyPurchasedAsset
functions/src/mediaMusicLicense.ts
  14 const musicTariffSource
  15 const microsPerCent
  16 const singleMinimumMicros
  17 const singleRateBps
  18 const validId
  19 const denied
  20 const review
  21 const contracts
  22 const sales
  23 type Contract
  27 const isDay
  29 function validatedMusicContract
  43 type MusicLicenseTerms
  47 type MusicLicenseQuote
  50 const isMusicLicenseSchema
  51 const needsMusicTariff
  52 function directSaleTerritories
  57 function checkDirectSaleCountry
  60 const isGemaReservation
  61 type Context
  64 async function currentMusicSource
  83 async function permitsMusicSample
  91 async function publicMusicOffer
  109 async function quoteMusicLicense
  175 function musicTermsForCountry
  191 function maxMusicRoyaltyMicros
  199 function musicCheckoutOptions
  204 const musicProductOptions
  205 const musicPriceOptions
  207 function settleMusicLicense
  212 function settleMusicLicenseLine
  221 function settleEvidence
  238 function musicQuoteFromTaxAmounts
  251 function roundMusicSale
  258 function allocateMusicReserve
  268 function bookMusicLicense
  276 function recordMusicDownload
  290 async function adminMusicLicensing
functions/src/mediaMusicRights.ts
  9 const verifyGalleryTrack
  18 const manageMediaMusicRights
functions/src/mediaOfferPreview.ts
  20 const exec
  21 type RenderResult
  22 const renders
  23 const previewError
  24 class UnsupportedPreviewSource
  28 function previewSeconds
  34 async function probe
  56 async function circleMediaDuration
  65 async function encode
  81 function videoHeader
  100 async function cachedMetadata
  105 async function previewImage
  122 async function render
  167 async function publishedOffer
  194 type OfferCheck
  197 async function sharedVideoRender
  225 type PreviewFile
  226 type Unchanged
  228 function preparePreview
  229 function preparePreview
  230 async function preparePreview
  280 function preparedOfferPreview
  284 const getMediaOfferPreview
functions/src/mediaPlatformCartAdjustments.ts
  7 type Part
  8 type Ref
  9 const timestamp
  13 async function platformCartAdjustment
functions/src/mediaPlatformCartAmounts.ts
  5 type Entry
  6 type PlatformPayout
  8 function checkSellerFeeCoverage
  22 function splitSellerAmount
  36 function sellerCartFees
  64 function nativeSellerPayouts
functions/src/mediaPricing.ts
  6 const mediaFolders
  7 type MediaType
  9 function releaseDetails
  19 function hasSaleRights
  24 function isBundleOnly
  28 function requireSingleOffer
  32 type CurrencyUse
  33 function currentMediaCurrency
  34 function mediaCurrency
  46 function configuredCredits
  51 function mediaPrice
  66 function validMediaId
  71 function mediaKey
  77 function identityUrl
  83 function sourceVersion
  87 function campaignSampleVersion
  91 function offerPreviewVersion
  95 function offerPreviewPath
  101 async function runMediaTransaction
  112 async function mediaCandidates
  124 async function readMediaOffer
  141 function storedMediaOffer
  171 type MediaOffer
  175 function historicalMatch
  194 async function scopedReceipt
  203 async function legacyOwnership
  220 function checkMediaQuote
  228 function checkedCreditPrice
  239 function stripeUnitAmount
functions/src/mediaPurchase.ts
  22 const purchaseMediaWithCredits
  33 const recordMomentDownload
  56 type CreditSnapshot
  58 async function previousDelivery
  66 async function historicalDelivery
  114 async function purchaseAction
  258 async function buyMediaWithCredits
functions/src/mediaReferenceRates.ts
  4 const source
  5 const currencies
  6 const dayMs
  7 type Rates
  8 type ReferenceRate
  9 let memory
  10 let retryAfter
  12 function usable
  17 function parseMediaRates
  33 async function load
  54 async function mediaReferenceRate
  70 function fxFeeBasis
functions/src/mediaSellerTax.ts
  8 type CartLine
  9 const review
  10 const taxRecords
  13 async function calculateCartMusicTax
  70 async function recordCartMusicTax
  86 type RefundedLine
  89 function refundedLineTax
  98 async function reverseCartMusicTax
  132 const reconcileMediaSellerTaxRefund
functions/src/mediaSettlementAdjustments.ts
  12 const idOf
  16 async function splitEuroMovement
  34 async function applyMovements
  102 async function applyRefund
  113 async function applyDispute
  124 async function reconcilePackageRefund
  171 async function reconcileSaleEvent
functions/src/mediaTimeline.ts
  15 function hasTimelineAudioSource
  20 function separatePreviewUrl
  31 function timelineCoverImages
  41 function epoch
  47 function timelineScheduleActive
  75 async function linkedMedia
  86 async function readDocuments
  95 function mediaLink
  106 function sellerReadyForSales
  112 function requireReadySeller
  119 type TimelineCursor
  120 type TimelinePage
  121 const pageSize
  122 const listConcurrency
  124 async function timelineRows
  134 const compareId
  138 function timelineOrder
  151 async function firstOccurrences
  185 async function publishedItems
  392 const getMediaTimelineOffers
functions/src/memoryApi.ts
  10 const avatarMemoryInsert
functions/src/memorySourceVisibility.ts
  5 function memorySourceId
  9 type Metadata
  11 function profileFile
  16 function reviewedFact
  21 function rawFileGuards
  34 function legacyFileMemory
  40 async function visibleAvatarMemory
functions/src/metaCampaignProvision.ts
  5 const graphRoot
  6 const numeric
  7 const imageHash
  8 type GraphObject
  21 type GraphReply
  26 const fail
  27 const digest
  29 async function graph
  47 async function list
  61 function createdId
  65 async function findNamed
  77 const startSecond
  78 const endSecond
  79 function assertPaused
  85 async function provisionMetaCampaign
functions/src/momentAvatarLabels.ts
  6 function momentAvatarLabel
  16 const getMomentAvatarLabels
functions/src/musicRightsDeclaration.ts
  3 const musicRightsSchema
  5 const territoryCodes
  11 type MusicRightsKind
  12 interface MusicClaim
  23 interface MusicRights
  31 function invalid
  35 function reference
  41 function musicClaim
  86 function currentMusicRights
functions/src/negotiatedTariffs.ts
  7 const downloadUsage
  8 type Usage
  9 type Tariff
  11 type TariffVersion
  12 type CountryRates
  13 const db
  14 const entries
  15 const dayFormat
  16 const licenseDay
  17 const isLicenseDate
  21 const scopeKey
  22 const fail
  23 const validKey
  25 function validated
  39 async function adminTariffs
  72 async function negotiatedCountries
  93 function tariffAmounts
functions/src/ownerAvatarListIndex.ts
  7 const searchFields
  8 const backfillPageSize
  12 function ownerListIndex
  24 function writeProjection
  42 async function syncOwnerListRow
  66 const indexOwnerAvatarList
  82 const prepareOwnerAvatarList
functions/src/ownerStorage.ts
  8 const freeBytes
  9 function activeStorageSubscription
  12 async function ownerHasPremium
  15 function galleryCapacity
  19 const store
  20 const hash
  21 const fileRef
  22 const validId
  28 async function revokeOwnerStorageWrites
  62 function scope
  70 type ObjectVersion
  72 async function observeObjects
  120 async function storageUsage
  152 async function recordObject
  175 const ownerObjectFinalized
  176 const ownerObjectDeleted
  180 async function reserveHeroReplacement
  200 const reserveOwnerStorage
functions/src/paymentMethods.ts
  18 function getStripe
  24 const createSetupIntent
  43 const createCardSetupCheckout
  54 const getPaymentMethods
  85 const deletePaymentMethod
  110 const setDefaultPaymentMethod
  138 const createPaymentIntentWithCard
functions/src/pinecone_service.ts
  11 interface ApprovedFactMetadata
  21 interface DocumentMetadata
  34 interface DocumentVector
  41 class PineconeService
functions/src/premiumGift.ts
  5 function billingUntil
  9 const premiumGiftUnits
  10 type GiftUnit
  11 const limits
  13 function premiumGiftFields
  21 function premiumGiftPeriod
functions/src/preparedAnswerIndex.ts
  9 const syncPreparedAnswer
  35 const preparedChatContext
functions/src/preparedContent.ts
  11 type Doc
  12 type Tx
  13 type AnswerScope
  14 function parseScope
  21 const scopeKey
  22 const preparedVoice
  23 function speechSettings
  36 function recordingRef
  39 function approvedRecordingRef
  42 function auditionRef
  45 async function approvedRecording
  54 async function readableScope
  70 async function productQuestions
  89 async function responseAttachment
  98 const avatarPreparedContent
functions/src/promotions.ts
  32 const promotionAction
functions/src/providerMedia.ts
  5 const region
  6 async function providerJson
  17 const visionFeatures
  23 const annotateAvatarImage
  41 const listAvatarVoices
  50 const transcribeAvatarAudio
functions/src/publicAvatarDirectory.ts
  12 const region
  13 const displayFields
  17 function projectPublicAvatar
  50 function releasedAvatarName
  55 const playbackFields
  62 function projectChatPlayback
  81 function validKey
  85 const searchCollection
  86 const nameFields
  87 const pageSize
  89 type Profile
  93 function mediaVersion
  98 async function withVideoPosters
  109 async function visibleProfiles
  121 function searchableName
  125 function directoryName
  131 async function openGalleryIds
  142 function galleryReference
  148 async function skipEmptyDiscoveryPages
  162 async function searchCoverage
  187 async function searchPublicNames
  210 async function favoriteLabels
  248 const getPublicAvatars
  386 async function releaseDynamics
  408 const notifyPublicAvatarChange
functions/src/purchaseConfirmation.ts
  11 type Data
  12 type Party
  13 type Entry
  14 type Contract
  15 type Confirmation
  16 type Message
  17 type Transport
  18 const queue
  19 const mailSecret
  20 const senderEmail
  21 const leaseMs
  23 const retryWindow
  24 const hash
  25 const clean
  26 const address
  27 function confirmedOrderAddress
  30 let publishedTerms
  31 function purchaseContract
  38 function enqueue
  42 const confirmationId
  43 async function confirmedTerms
  50 function queueCartConfirmation
  71 function queueSingleConfirmation
  80 function queueTimelineBookingConfirmation
  88 function confirmationMessage
  113 function provider
  138 async function deliverConfirmation
  205 const sendPurchaseConfirmation
  208 const retryPurchaseConfirmations
functions/src/rag_service.ts
  8 interface RAGRequest
  20 interface RAGResponse
  27 class RAGService
functions/src/runtime.ts
  3 const target
functions/src/savedCardIntent.ts
  7 async function savedCardIntent
functions/src/searchGrams.ts
  1 const overflowGram
  3 function searchGrams
functions/src/sellerDisclosure.ts
  7 type SellerDisclosure
  13 function publicSeller
  32 function quotedSeller
  38 const setSellerDisclosure
functions/src/sellerFees.ts
  5 const sellerFeeVersion
  6 const legacySellerFeeVersion
  8 function hasNegotiatedFeeConsent
  12 function hasSellerFeeConsent
  17 function sellerFeeTextLocale
functions/src/sellerOnboarding.ts
  10 const consentVersion
  11 const previousConsentVersion
  13 function appOrigin
  27 async function verifiedSellerEmail
  39 async function startSellerOnboarding
functions/src/sellerWithdrawal.ts
  11 const problem
  12 const pending
  13 const stamp
  14 const policyRef
  15 const hour
  16 type PayoutTariff
  17 async function payoutTariff
  20 async function setPayoutTariff
  32 function terms
  44 function identifiedRejection
  50 const sellerWithdrawal
functions/src/serviceCredits.ts
  8 const liveAvatarCost
  12 const isLiveAvatarModel
  15 function livePlaybackModel
  24 function generationRef
  31 async function ownedAvatar
  50 async function refundLiveAvatar
  76 const normalizeCreditWallet
  84 const spendServiceCredits
functions/src/shopCheckoutRecovery.ts
  4 async function recoverShopCheckout
functions/src/storageSubscription.ts
  11 const storagePlans
  15 type Plan
  16 const validPlan
  17 const invalid
  18 const rootFor
  19 const refId
  20 const stamp
  22 async function releaseOrder
  29 async function sessionFor
  51 function nextStorageYear
  58 function storagePeriodChanges
  64 async function recordStoragePeriod
  82 async function endStoragePeriod
  96 async function reconcileStorageEnd
  113 async function settleStorageYear
  132 async function settleStorageInvoice
  153 const manageStorageSubscription
functions/src/storedVideoPreview.ts
  7 async function storedVideoPreview
  27 async function videoStart
functions/src/stripeAccountOwner.ts
  8 async function accountDeletionPending
  16 async function activeAccountOwners
  27 function customerForUser
  28 function customerForUser
  29 async function customerForUser
  59 const sellerAccountBinding
  61 async function isHistoricalSellerAccount
  67 async function stripeAccountBelongsTo
  80 async function sellerUidForStripeAccount
  89 async function ownedStripeAccount
  97 async function requireCard
functions/src/stripeCheckout.ts
  22 const getStripe
  27 const creditPackages
  29 function creditsShopQuote
  39 async function settleCreditsShopSession
  106 async function startCreditsPackage
  177 async function checkCreditPackages
  208 async function expireCreditsPackage
  228 const createCreditsCheckoutSession
  236 const manageCreditSubscription
  244 async function confirmedCheckoutDetails
  278 const getCreditsCheckoutDetails
  293 const stripeWebhook
functions/src/stripeConnect.ts
  13 async function handleConnectedPayment
  33 const getStripe
  41 const createConnectedAccount
  54 const stripeConnectWebhook
  102 async function handleAccountUpdated
  125 async function handleAccountDeauthorized
  148 const processCreditsPayment
  163 const refreshSellerStatus
  195 const disconnectSellerAccount
  274 const requestSellerDisconnect
  325 const createSellerDashboardLink
functions/src/stripeEnvironment.ts
  6 function stripeKey
  18 function stripeModeMatches
  22 function signingSecret
  33 function projectStripeOrigin
  41 function checkoutBelongsHere
  48 async function ownsStripeSession
functions/src/textToSpeech.ts
  9 interface TTSRequest
  16 interface TTSResponse
  28 async function generateSpeech
  91 function generateSSML
  105 function validateTextLength
functions/src/tiktokCampaignProvision.ts
  5 type Row
  6 const total
  7 const disabled
  8 const enabled
  9 const digest
  12 function requireState
  16 function providerId
  22 function sameMembers
  29 const scheduleTime
  32 async function request
  68 async function list
  81 function unique
  87 async function uploadMaterial
  115 function caption
  126 interface ExpectedAd
  128 function verifyAd
  147 async function provisionTikTokCampaign
functions/src/tiktok_prefetch.ts
  9 const db
  11 const tiktokPrefetch
functions/src/timelineAds.ts
  22 type Tx
  23 type Doc
  24 const db
  25 const ads
  26 const settings
  27 const impressions
  28 const visibleMs
  29 const inc
  30 const del
  31 const positive
  32 const key
  33 const deny
  34 function tariff
  41 async function timelinePackagePrice
  56 async function track
  82 async function verify
  90 function ownerRow
  98 async function circlePackages
  112 async function manage
  244 async function close
  260 async function list
  271 function eligible
  276 const consentRef
  277 async function preference
  288 async function inAudience
  304 function knownUnavailable
  305 async function validTrack
  315 function daily
  318 const memberAudienceId
  323 async function eraseAdAudience
  350 const placement
  351 async function deliver
  385 const isGuest
  386 async function event
  477 async function report
  523 const timelineAdAction
  544 const closeTimelineAds
functions/src/trackDuration.ts
  10 const maxSingleMs
  11 const run
  12 const invalid
  13 const trackTooLong
  17 async function inspectTrackFile
  58 async function inspectStoredTrack
functions/src/trimVideo.ts
  13 const allowCors
  17 function trimProgress
  54 async function ownsVideo
  67 const trimVideo
functions/src/verifiedStillImage.ts
  6 const pngSignature
  7 const pngChunks
  9 function standalonePng
  23 function standaloneJpeg
  54 async function confirmedStillImageBytes
  65 const pending
  66 let previousInspection
  68 async function isVerifiedStillImage
functions/src/vertexAI.ts
  11 interface VideoGenerationRequest
  21 interface VideoGenerationResponse
  36 async function generateLipsyncVideo
  144 function createVideoGenerationPrompt
  172 function estimateVideoDuration
  181 function pcmToWav
  204 function validateVideoRequest
functions/src/videoPoster.ts
  14 const run
  15 const allowCors
  19 async function uploadVideoPoster
  38 class PosterError
  42 function validId
  46 function videoPath
  68 async function currentVideo
  92 async function extractFrame
  104 const extractVideoFrameAtPosition
functions/src/videoPreviewJobs.ts
  11 const region
  12 const videoDocument
  13 const sources
  14 const byName
  18 async function registerVideo
  42 const queueVideoPreview
  50 const queueReplacedVideoObject
  72 class ObsoleteVideo
  74 const generateVideoPreview
  105 async function registerExistingVideos
  126 const backfillVideoPreviews
functions/src/weeklyMediaMaintenance.ts
  6 const statePath
  7 const region
  9 async function repairAvatar
  29 const scheduledStorageClean
  44 const advanceWeeklyMediaMaintenance
  79 const retryWeeklyMediaMaintenance
functions/src/x_thumb.ts
  4 const UA
  7 async function fetchText
  20 function postUrl
  26 function extractThumb
  36 function imageUrl
  51 const xThumb
~~~
