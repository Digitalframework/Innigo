# Innigo

## Anmeldung und Registrierung

Die öffentlichen Angular-Seiten `/login`, `/registrieren` und `/login/ott` verwenden
das Design der Startseite. Der AuthAndSecurity-Dienst muss lokal auf Port 8080 laufen.
Die Anmeldung erfolgt ohne Passwort über E-Mail-Link/Einmalcode oder über Google.

- Die Startseite verlinkt auf die Angular-Formulare im selben Tab.
- Geschützte Seiten leiten zu `/login?next=…` weiter. Als Rücksprungziele sind nur
  `/designer`, `/profil` und `/guthaben` zugelassen.
- Nach einer Linkanforderung erscheint die Bestätigungsseite. Ein E-Mail-Code wird
  erst durch einen ausdrücklichen Klick bestätigt; ein GET verbraucht ihn nicht.
- Google nutzt die bestehende Backend-Anmeldung in einem neuen Tab. Bei der Rückkehr
  wird die Sitzung geprüft. Eine manuelle Prüfung ist ebenfalls möglich.

### Bestehende Backend-Schnittstellen

`AuthFormsService` ist ein Adapter für die vorhandenen Spring-/Thymeleaf-Formulare,
keine neue JSON-API. Er liest einen frischen CSRF-Wert aus der passenden Formularseite,
sendet URL-kodierte Formulardaten mit Session-Cookie und wertet die Ziel-URL des
Redirects aus. Backend-HTML wird nicht in die Angular-Oberfläche eingesetzt.

Verwendet werden `/login`, `/register`, `/ott/generate`, `/ott/sent`, `/login/ott`
und der vorhandene Token-Endpunkt `/api/token`. Änderungen an den Backend-Pfaden,
dem CSRF-Feld `_csrf` oder den Redirect-Fehlercodes müssen im Adapter berücksichtigt werden.

### Proxy und Deployment

Der Dev-Server verwendet `proxy.conf.cjs`: `/auth/**` geht an Port 8080, wobei der
Präfix entfernt wird. Lokale Backend-Redirects bekommen den Präfix wieder, damit
XHR-Aufrufe nicht versehentlich auf den Angular-Seiten landen. Nach einer Änderung
der Proxy-Konfiguration den Dev-Server neu starten.

Im Deployment muss der Reverse-Proxy dasselbe Routing inklusive der Umschreibung
lokaler `Location`-Header bereitstellen. Cookies und CSRF-Schutz müssen erhalten bleiben.
Die InjectionTokens `AUTH_BASE_URL`, `AUTH_FORMS_BASE_URL` und `AUTH_GOOGLE_URL`
können über Angular-Provider an die jeweilige Umgebung angepasst werden.
Für E-Mail-Links direkt auf die Angular-Bestätigungsseite im AuthAndSecurity-Dienst
`app.ott.base-url` auf die öffentliche Frontend-Origin setzen (ohne `/auth` oder
`/login/ott`). Der Dienst hängt `/login/ott?token=…` selbst an. Bestehende E-Mails
mit Backend-Links können weiterhin dort bestätigt werden; alternativ lässt sich
der enthaltene Code direkt in Angular eingeben.

Die automatisierten Tests mocken den Versand und die erfolgreiche Anmeldung.
Sie erzeugen keine Accounts und versenden keine E-Mails.

## Bildgenerierung

Der Designer ruft `generation-backend-python` (Flask, Port 5000) auf. Der Dev-Server
leitet `/generation-api/**` per `proxy.conf.cjs` auf `http://localhost:5000/api/**`
weiter; das JWT hängt der `authInterceptor` an.

Ablauf pro Bild: `POST /generation-api/generate` antwortet sofort mit `202 { jobId }`,
danach fragt `GenerationService` alle 2,5 s `GET /generation-api/jobs/{jobId}` ab, bis
der Job `done` oder `failed` ist, und lädt dann `GET …/jobs/{jobId}/image`. Bei 2–4
Bildern laufen entsprechend viele Jobs parallel; das Lade-Overlay zeigt den Fortschritt.

Voraussetzungen lokal: AuthAndSecurity (8080), generation-backend (8081, Katalog) und
generation-backend-python (5000, Standard `TASKS_MODE=local`). Im Möbel-Panel muss
mindestens ein Katalog-Möbelstück ausgewählt sein, sonst startet keine Generierung.

Ohne Backend (reine UI-Arbeit) liefert `GENERATION_MODE = 'mock'` Platzhalterbilder:

```ts
// app.config.ts
{ provide: GENERATION_MODE, useValue: 'mock' },
```

## Einzelne Möbel austauschen und verschieben

Im Modus „Einzelne Möbel austauschen“ zieht man einen Rahmen um ein Möbelstück.
Beim Loslassen wird daraus per Segmentierung eine exakte Auswahl (Umriss mit
„laufenden Ameisen“). Beim Überfahren zeigt der Rahmen oben rechts ein X zum
Entfernen und in der Mitte ein Kreuz zum Verschieben. Verschobene Auswahlen
bedeuten: altes Möbelstück entfernen, neues an der Zielposition einsetzen.

Die Auswahl kommt von SAM 2.1 in generation-backend-python. Ohne Backend
(reine UI-Arbeit) liefert `SEGMENTATION_MODE = 'mock'` eine Ellipse im Rahmen:

```ts
// app.config.ts
{ provide: SEGMENTATION_MODE, useValue: 'mock' },
```

Endpunkt: `POST /generation-api/segment_selection`
(multipart: `image`, `photo_id` zum Cachen des Bild-Embeddings, `box` als JSON
`[x0, y0, x1, y1]` normiert auf 0–1). Antwort: `{ "polygons": [[[x, y], …]], "score"?: number }`,
ebenfalls normiert. Schlägt die Segmentierung fehl, bleibt der Rahmen als Fläche.

Beim Generieren wird die gemerkte Position verwendet: `POST /generate` bekommt
das Feld `edits` (siehe `FurnitureEdit` in `generation.service.ts`): ein Array
von Platzierungen, eine je markiertem Möbelstück, mit `image_id` (welches
Katalog-Möbel), `position` (wo es auf dem Boden steht) und `remove` (Umriss des
alten Möbelstücks). So lassen sich beliebig viele Möbel austauschen und
verschieben, auch mehrfach mit demselben Katalog-Möbel. Zuordnung: Ist genau ein
Katalog-Möbel gewählt, ersetzt es alle markierten; sonst der Reihe nach (erstes
markiertes ↔ erstes gewähltes). Das Backend entfernt die alten Möbel aus dem
Foto und stellt die Katalog-Möbel an die Positionen, statt sie an einer Wand zu
planen.

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 21.2.19.

## Development server

To start a local development server, run:

```bash
ng serve
```

Once the server is running, open your browser and navigate to `http://localhost:4200/`. The application will automatically reload whenever you modify any of the source files.

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This will compile your project and store the build artifacts in the `dist/` directory. By default, the production build optimizes your application for performance and speed.

## Running unit tests

To execute unit tests with the [Vitest](https://vitest.dev/) test runner, use the following command:

```bash
ng test
```

## Running end-to-end tests

For end-to-end (e2e) testing, run:

```bash
ng e2e
```

Angular CLI does not come with an end-to-end testing framework by default. You can choose one that suits your needs.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
