import { HttpErrorResponse, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { from, throwError } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { AuthService } from '../services/auth.service';
import { AppEnvService } from '../services/app-env.service';

/**
 * Sends the Cognito ID token with every WCIP API call so the API Gateway
 * authorizer (WCApiAuthorizer) can identify the caller.
 *
 *  - Only requests to the configured API endpoints get the header — never
 *    assets/environment.json or third-party URLs.
 *  - The token is refreshed shortly before it expires; a 401 triggers one
 *    refresh-and-retry, and if that fails the session is ended.
 *  - A 403 whose message says the account is expired/deactivated (demo trial
 *    over, admin deactivated it) ends the session and shows that message on
 *    the login page.
 * Public routes (demo registration, failed-login counters) simply go out with
 * no header when nobody is signed in.
 */
const SESSION_OVER = /(demo account has expired|demo account has been deactivated|account is inactive or disabled|account was not found)/i;

export const tokenInterceptor: HttpInterceptorFn = (req, next) => {
  const env = inject(AppEnvService);
  const auth = inject(AuthService);
  const router = inject(Router);

  if (!isApiCall(req.url, env)) return next(req);

  return from(auth.getValidIdToken()).pipe(
    switchMap((token) => next(withToken(req, token))),
    catchError((err: unknown) => {
      if (!(err instanceof HttpErrorResponse)) return throwError(() => err);

      if (err.status === 401 && auth.getIdToken()) {
        return from(auth.refreshToken()).pipe(
          switchMap((fresh) => {
            if (!fresh) {
              endSession(auth, router, 'Your session has expired. Please sign in again.');
              return throwError(() => err);
            }
            return next(withToken(req, fresh));
          })
        );
      }

      const message: string = err.error?.message || '';
      if (err.status === 403 && SESSION_OVER.test(message)) {
        endSession(auth, router, message);
      }
      return throwError(() => err);
    })
  );
};

function isApiCall(url: string, env: AppEnvService): boolean {
  // The config itself is loaded over HTTP at startup — before that, nothing is an API call.
  let bases: string[];
  try {
    bases = [env.endpointUrl(), env.fieldApiUrl()].filter((b) => b && b !== 'unknown');
  } catch {
    return false;
  }
  return bases.some((b) => url.startsWith(b.replace(/\/+$/, '')));
}

function withToken(req: HttpRequest<unknown>, token: string | null): HttpRequest<unknown> {
  return token ? req.clone({ setHeaders: { Authorization: token } }) : req;
}

function endSession(auth: AuthService, router: Router, message: string): void {
  // On the login page itself the component shows the error; don't bounce.
  const onLogin = router.url === '/' || router.url.startsWith('/login');
  auth.clearSession();
  if (!onLogin) router.navigate(['/login'], { state: { message } });
}
