import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';

@Catch()
export class PgExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: any, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse();
    const req = ctx.getRequest();
    const requestId = req.requestId || req.headers['x-request-id'] || 'unknown';

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      return res.status(status).json({
        statusCode: status,
        requestId,
        timestamp: new Date().toISOString(),
        path: req.url,
        ...(typeof body === 'string' ? { message: body } : body),
      });
    }

    // Translate PostgreSQL error codes into clean HTTP responses without leaking internals
    const pgCode = exception?.code;
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';

    if (pgCode === '23505') {
      status = HttpStatus.CONFLICT;
      message = `Duplicate record conflict: ${exception?.detail || 'unique constraint violated'}`;
    } else if (pgCode === '23503') {
      status = HttpStatus.BAD_REQUEST;
      message = `Referenced entity does not exist: ${exception?.detail || 'foreign key violation'}`;
    } else if (pgCode === '23514') {
      status = HttpStatus.BAD_REQUEST;
      message = `Business rule / constraint violation: ${exception?.constraint || 'check constraint failed'}`;
    } else if (pgCode === '22P02') {
      status = HttpStatus.BAD_REQUEST;
      message = 'Invalid data format supplied';
    } else {
      this.logger.error(
        `[${requestId}] Unhandled error on ${req.method} ${req.url}: ${exception?.message}`,
        exception?.stack,
      );
    }

    return res.status(status).json({
      statusCode: status,
      requestId,
      timestamp: new Date().toISOString(),
      path: req.url,
      message,
    });
  }
}
