import {
  HttpErrorResponse,
  HttpEvent,
  HttpHandlerFn,
  HttpRequest,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { ErrorHandlerService } from '@core/services/error-handler.service';
import { Observable, catchError, throwError } from 'rxjs';
import { INLINE_ERRORS } from './inline-errors.context';

export function errorInterceptor(
  req: HttpRequest<unknown>,
  next: HttpHandlerFn,
): Observable<HttpEvent<unknown>> {
  const errorHandler = inject(ErrorHandlerService);

  return next(req).pipe(
    catchError((err: HttpErrorResponse) => {
      // Usar el servicio centralizado para manejar errores,
      // salvo que quien hizo el pedido muestre el error en su lugar
      if (!req.context.get(INLINE_ERRORS)) {
        errorHandler.handleError(err);
      }
      return throwError(() => err);
    }),
  );
}
