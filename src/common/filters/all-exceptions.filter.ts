import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { Response } from 'express';
import type { RequestWithContext } from '../guards/api-key-rbac.guard';

interface PgErrorLike {
  code?: string;
}

const STATUS_NAMES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Payload Too Large',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithContext>();

    const requestId =
      request?.requestId ||
      (typeof request?.headers?.['x-request-id'] === 'string'
        ? request.headers['x-request-id']
        : randomUUID());

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const resBody = exception.getResponse();
      if (statusCode >= 500 && statusCode !== HttpStatus.SERVICE_UNAVAILABLE) {
        message = 'Internal server error';
      } else if (typeof resBody === 'string') {
        message = resBody;
      } else if (typeof resBody === 'object' && resBody !== null) {
        const bodyObj = resBody as Record<string, unknown>;
        if (Array.isArray(bodyObj.message)) {
          message = bodyObj.message.map(String).join('; ');
        } else if (typeof bodyObj.message === 'string') {
          message = bodyObj.message;
        } else {
          message = exception.message || STATUS_NAMES[statusCode] || 'Error';
        }
      }
    } else if (this.isPgError(exception)) {
      const code = exception.code;
      if (code === '23505') {
        statusCode = HttpStatus.CONFLICT;
        message = 'Resource already exists';
      } else if (code === '23503') {
        statusCode = HttpStatus.BAD_REQUEST;
        message = 'Referenced resource does not exist';
      } else if (code === '23514') {
        statusCode = HttpStatus.CONFLICT;
        message = 'Data constraint violation';
      } else if (code === '22P02' || code === '22003') {
        statusCode = HttpStatus.BAD_REQUEST;
        message = 'Invalid input value';
      } else {
        statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
        message = 'Database operation failed';
      }
    } else if (
      typeof exception === 'object' &&
      exception !== null &&
      'name' in exception &&
      (exception as { name: string }).name === 'MulterError'
    ) {
      statusCode = HttpStatus.BAD_REQUEST;
      message = 'Invalid multipart file upload';
    } else if (
      typeof exception === 'object' &&
      exception !== null &&
      'type' in exception &&
      (exception as { type: string }).type === 'entity.too.large'
    ) {
      statusCode = HttpStatus.PAYLOAD_TOO_LARGE;
      message = 'Request payload too large';
    }

    const errorName = STATUS_NAMES[statusCode] || HttpStatus[statusCode] || 'Error';

    response.status(statusCode).json({
      statusCode,
      error: errorName,
      message,
      requestId,
      timestamp: new Date().toISOString(),
    });
  }

  private isPgError(err: unknown): err is PgErrorLike {
    return (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      typeof (err as PgErrorLike).code === 'string'
    );
  }
}
