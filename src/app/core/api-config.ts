import { InjectionToken } from '@angular/core';

/** Basis-URL von generation-backend (Port 8081). */
export const DEFAULT_API_BASE_URL = 'http://localhost:8081/api';

/**
 * Basis-URL von AuthAndSecurity (Port 8080) — stellt die JWTs für alle Backends aus.
 *
 * Bewusst relativ: AuthAndSecurity hat keinerlei CORS-Konfiguration, ein direkter
 * XHR von `localhost:4200` auf `localhost:8080` wird also vom Browser geblockt.
 * `proxy.conf.cjs` leitet `/auth/**` im Dev-Server auf Port 8080 um — damit ist
 * der Aufruf same-origin und das Session-Cookie (Domain `localhost`, Ports sind
 * für Cookies irrelevant) wird mitgeschickt. Beim Deployment entweder denselben
 * Reverse-Proxy-Pfad bereitstellen oder `AUTH_BASE_URL` überschreiben — Letzteres
 * setzt dann CORS mit `allowCredentials` auf AuthAndSecurity voraus.
 */
export const DEFAULT_AUTH_BASE_URL = '/auth/api';

/**
 * Basis-URL des Python-Bildgenerierungs-Backends (generation-backend-python, Port 5000).
 *
 * Relativ aus demselben Grund wie `DEFAULT_AUTH_BASE_URL`: Das Flask-Backend hat
 * keine CORS-Konfiguration. `proxy.conf.cjs` leitet `/generation-api/**` im
 * Dev-Server auf `http://localhost:5000/api/**` um. Beim Deployment denselben
 * Pfad im Reverse-Proxy bereitstellen oder `GENERATION_API_BASE_URL` überschreiben.
 */
export const DEFAULT_GENERATION_API_BASE_URL = '/generation-api';

/**
 * `api`: echte Generierung über generation-backend-python (Jobs + Polling).
 * `mock`: Platzhalterbilder ohne Backend — für reine UI-Arbeit.
 */
export type GenerationMode = 'api' | 'mock';

/** Öffentliche Angular-Anmeldeseite. */
export const DEFAULT_AUTH_LOGIN_URL = '/login';

export const API_BASE_URL = new InjectionToken<string>('API_BASE_URL', {
  providedIn: 'root',
  factory: () => DEFAULT_API_BASE_URL,
});

export const GENERATION_API_BASE_URL = new InjectionToken<string>('GENERATION_API_BASE_URL', {
  providedIn: 'root',
  factory: () => DEFAULT_GENERATION_API_BASE_URL,
});

export const GENERATION_MODE = new InjectionToken<GenerationMode>('GENERATION_MODE', {
  providedIn: 'root',
  factory: () => 'api',
});

/**
 * `api`: `POST /generation-api/segment_selection` — SAM 2.1 in
 * generation-backend-python. Ist SAM dort nicht installiert (503), bleibt der
 * gezogene Rahmen als Fläche.
 * `mock`: Ellipse im Rahmen, ganz ohne Backend — für reine UI-Arbeit.
 */
export type SegmentationMode = 'api' | 'mock';

export const SEGMENTATION_MODE = new InjectionToken<SegmentationMode>('SEGMENTATION_MODE', {
  providedIn: 'root',
  factory: () => 'api',
});

export const AUTH_BASE_URL = new InjectionToken<string>('AUTH_BASE_URL', {
  providedIn: 'root',
  factory: () => DEFAULT_AUTH_BASE_URL,
});

export const AUTH_LOGIN_URL = new InjectionToken<string>('AUTH_LOGIN_URL', {
  providedIn: 'root',
  factory: () => DEFAULT_AUTH_LOGIN_URL,
});

export const AUTH_FORMS_BASE_URL = new InjectionToken<string>('AUTH_FORMS_BASE_URL', {
  providedIn: 'root',
  factory: () => '/auth',
});

export const AUTH_GOOGLE_URL = new InjectionToken<string>('AUTH_GOOGLE_URL', {
  providedIn: 'root',
  factory: () => 'http://localhost:8080/oauth2/authorization/google',
});
