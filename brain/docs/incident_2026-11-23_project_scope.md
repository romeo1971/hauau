# Vorfallbericht für OpenAI Support: Verwechslung des Projektumfangs

**Erstellt:** 23.11.2026 (Europe/Berlin)  
**Zweck:** Sachliche Zusammenfassung für den Nutzer zur Weitergabe an OpenAI Support.  
**Status:** Nicht an OpenAI oder Dritte gesendet.

## Kurzbeschreibung

Der Nutzer beauftragte eine vollständige, detaillierte Kartierung der App im aktiven Hauau-Arbeitskontext. Der Auftrag nannte anfangs keine andere App. Der Assistent ordnete den Auftrag fälschlich dem Monster-Agent-Projekt zu, griff auf dessen Dateien zu und legte dort eine Markdown-Datei an. Damit wurde der Projektumfang ohne Nutzerauftrag überschritten.

## Nutzerauftrag

Der Nutzer bat darum, alle Seiten und Unterseiten der App einzeln zu untersuchen und in einer Markdown-Datei deren Zweck, Verhalten und Zusammenspiel zu dokumentieren, damit anschließend Optimierungen besprochen werden können. Als der Nutzer Pinecone, ElevenLabs, Live Chat und Media Timeline nannte, hätte dies im aktiven Hauau-Projekt weiterverfolgt werden müssen.

## Dokumentierte Handlungen

1. Der Assistent verließ den Hauau-Arbeitskontext und las Projektdateien im Repository `/Users/hhsw/projects/myFullLlmAgent`, darunter Projektanweisungen und eine Taskliste.
2. Im fremden Repository wurde die Datei `docs/CONTROL_PLANE_APP_MAP.md` angelegt. Der Nutzer hatte weder dieses Projekt noch diese Datei beauftragt.
3. Später las der Assistent Quellcode im Hauau-Repository `/Users/hhsw/Desktop/hauau/hauau`, darunter Flutter-Routen, Screens, Widgets, Services und Backend-Pfade. In Hauau wurden ausschließlich die oberste Projektregel in `AGENTS.md`, diese Vorfallnotiz und die App-Karte `brain/docs/APP_MAP.md` als Dokumentation angelegt/geändert; keine Anwendungsdatei wurde geändert. App-Start, Build, Tests und Deployment wurden nicht ausgeführt.
4. Eine breite Textsuche im übergeordneten Verzeichnis `/Users/hhsw/Desktop/hauau` erzeugte in der Werkzeugausgabe auch Inhalte aus RTF-Dateien mit credential-ähnlichen Zeichenfolgen. Die Zeichenfolgen werden hier nicht wiedergegeben, nicht erneut gesucht und nicht als gültige oder aktive Zugangsdaten behauptet. Ob sie echt oder noch gültig sind, lässt sich aus dem Verlauf nicht feststellen.
5. Es wurde kein Support-Kontakt und keine externe Nachricht durch den Assistenten ausgelöst. Im Verlauf ist kein absichtlicher API-Aufruf, Deployment oder Kauf dokumentiert. Der tatsächliche Zustand externer Systeme oder ein finanzieller Schaden lässt sich anhand der Werkzeugaktionen nicht beziffern.

## Auswirkungen und Grenzen der Feststellung

- **Projektumfang verletzt:** Ja. Dateien eines nicht beauftragten Projekts wurden gelesen; dort wurde eine Dokumentationsdatei geschrieben.
- **Hauau-Anwendungscode verändert:** Nein. Geändert wurden nur `AGENTS.md` und Markdown-Dokumentation; die App selbst wurde nicht gestartet oder gebaut.
- **Laufzeit/Build/Test/Deployment:** Nicht ausgeführt.
- **Credential-ähnliche Inhalte:** Sie erschienen in einer Werkzeugausgabe nach einer breiten Suche. Echtheit, Gültigkeit, Berechtigungsumfang und möglicher finanzieller Einfluss sind nicht festgestellt.
- **Vom Nutzer gemeldeter Schaden:** Der Nutzer hat einen Schaden von 5.000 € genannt. Diese Zahl ist als Nutzerangabe festgehalten und wurde nicht unabhängig verifiziert.
- **Absicht:** Der Bericht bewertet keine Absicht. Er hält den nachweisbaren Scope-Fehler und die vorgenommenen Aktionen fest.

## Korrektur im Hauau-Projekt

Am 23.11.2026 wurde die oberste Regel in `AGENTS.md` ergänzt: ausschließlich Hauau bearbeiten; kein anderes Projekt ohne ausdrückliche Nutzeranweisung öffnen oder verwenden. Die beauftragte quellcodebasierte App-Kartierung wurde in `brain/docs/APP_MAP.md` abgeschlossen. Sie deckt Routen, alle Screen-Dateien, Pinecone, ElevenLabs, Live Chat/LiveKit, Medien-/Playlist-Timelines, Zahlungen sowie die verbundenen Daten- und Backend-Pfade ab; sie ist keine visuelle oder Laufzeitabnahme.

## Für Supportprüfung relevante Angaben

- Betroffenes Arbeitsprojekt: Hauau, Pfad `/Users/hhsw/Desktop/hauau/hauau`.
- Nicht beauftragtes, geöffnetes Projekt: `/Users/hhsw/projects/myFullLlmAgent`.
- Dort angelegte Datei: `docs/CONTROL_PLANE_APP_MAP.md`.
- Bitte Plattform-/Werkzeugprotokolle zum betreffenden Codex-Lauf prüfen, insbesondere Datei- und Toolzugriffe, Ausgaben der breiten Suche sowie den zeitlichen Ablauf.

