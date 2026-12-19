import { inject } from '@angular/core';
import { ActivatedRouteSnapshot, CanActivateFn, Router, RouterStateSnapshot } from '@angular/router';
import { DemoService } from '../../services/demo.service';
import { AuthService } from '../../services/auth.service';

/**
 * Keeps demo accounts inside the demo: they may open only /demo and
 * /survey/<one of their demo survey ids>. Anything else (admin, other surveys,
 * submissions, data explorer, change-password…) redirects to /demo.
 * A trial that has run out ends the session here as well (the API
 * authorizer enforces the same rules server-side).
 *
 * Non-demo users are sent away from /demo to their normal home.
 * Use as canActivateChild on the layouts and canActivate on single routes.
 */
export const demoGuard: CanActivateFn = (_route: ActivatedRouteSnapshot, state: RouterStateSnapshot) => {
  const demo = inject(DemoService);
  const router = inject(Router);
  const auth = inject(AuthService);
  const path = state.url.split(/[?#]/)[0];

  if (!demo.isDemoUser()) {
    return path === '/demo' ? router.parseUrl(demo.homeRoute()) : true;
  }

  if (demo.isTrialOver()) {
    auth.clearSession();
    router.navigate(['/login'], {
      state: { message: 'Your demo account has expired. Please contact the administrator to continue.' },
    });
    return false;
  }

  if (path === '/demo') return true;
  const m = /^\/survey\/(\d+)$/.exec(path);
  if (m && demo.demoSurveyIds().includes(Number(m[1]))) return true;
  return router.parseUrl('/demo');
};
