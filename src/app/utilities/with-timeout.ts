import { MonoTypeOperatorFunction, TimeoutError, throwError } from 'rxjs';
import { catchError, timeout } from 'rxjs/operators';

// RxJS's timeout() throws a TimeoutError whose .message is the literal string
// "Timeout has occurred" — components display err.message directly to users,
// so without this that internal library string leaks straight to the screen
// (typically on a slow mobile connection or a cold Lambda start).
export function withTimeout<T>(ms: number): MonoTypeOperatorFunction<T> {
  return (source) => source.pipe(
    timeout(ms),
    catchError(err => {
      if (err instanceof TimeoutError) {
        return throwError(() => new Error('The server is taking longer than expected to respond. Please check your connection and try again.'));
      }
      return throwError(() => err);
    })
  );
}
