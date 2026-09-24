import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { catchError, map, of, timeout } from 'rxjs';
import { AuthService } from './auth.service';

export const authGuard: CanActivateFn = (_route, state) => {
  const router = inject(Router);
  return inject(AuthService)
    .getToken()
    .pipe(
      timeout(10_000),
      map(() => true),
      catchError(() => of(router.createUrlTree(['/login'], { queryParams: { next: state.url } }))),
    );
};
