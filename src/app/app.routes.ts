import { Routes } from '@angular/router';
import { authGuard } from './core/auth.guard';

export const routes: Routes = [
  {
    // Startseite. Anmeldung, Registrierung und Code-Bestätigung öffnen sich als
    // Pop-up darüber (Kind-Routen im <router-outlet> der Startseite), damit
    // Links aus E-Mails und der Auth-Guard weiter auf /login usw. zeigen können.
    path: '',
    loadComponent: () => import('./pages/landing/landing-page').then((m) => m.LandingPage),
    title: 'Innigo — Dein Raum. Neu gedacht.',
    children: [
      {
        path: 'login',
        loadComponent: () => import('./pages/auth/auth-page').then((m) => m.AuthPage),
        data: { mode: 'login' },
        title: 'Innigo — Anmelden',
      },
      {
        path: 'registrieren',
        loadComponent: () => import('./pages/auth/auth-page').then((m) => m.AuthPage),
        data: { mode: 'register' },
        title: 'Innigo — Account erstellen',
      },
      {
        path: 'login/ott',
        loadComponent: () => import('./pages/auth/auth-page').then((m) => m.AuthPage),
        data: { mode: 'confirm' },
        title: 'Innigo — E-Mail bestätigen',
      },
    ],
  },
  {
    path: '',
    loadComponent: () => import('./layout/workspace-layout').then((m) => m.WorkspaceLayout),
    children: [
      {
        path: 'designer',
        canActivate: [authGuard],
        loadComponent: () => import('./pages/designer/designer-page').then((m) => m.DesignerPage),
        title: 'Innigo — Designer',
      },
      {
        path: 'profil',
        canActivate: [authGuard],
        loadComponent: () => import('./pages/profile/profile-page').then((m) => m.ProfilePage),
        title: 'Innigo — Profil',
      },
      {
        path: 'guthaben',
        canActivate: [authGuard],
        loadComponent: () => import('./pages/billing/billing-page').then((m) => m.BillingPage),
        title: 'Innigo — Guthaben & Tarife',
      },
      {
        // Rücksprung von PayPal; die URLs baut AuthAndSecurity (PaypalService).
        path: 'paypal/success',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./pages/paypal-return/paypal-return-page').then((m) => m.PaypalReturnPage),
        data: { outcome: 'success' },
        title: 'Innigo — Zahlung',
      },
      {
        path: 'paypal/cancel',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./pages/paypal-return/paypal-return-page').then((m) => m.PaypalReturnPage),
        data: { outcome: 'cancel' },
        title: 'Innigo — Zahlung',
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
