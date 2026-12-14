import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });

  app.use(helmet({ contentSecurityPolicy: false }));

  const rawOrigins = (process.env.CORS_ORIGINS || '*').trim();
  const origin =
    rawOrigins === '*' || rawOrigins.length === 0
      ? true
      : rawOrigins
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean);

  app.enableCors({
    origin,
    allowedHeaders: ['Content-Type', 'x-api-key', 'x-user-role', 'x-request-id'],
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  });

  app.useBodyParser('json', { limit: '5mb' });
  app.useBodyParser('urlencoded', { extended: true, limit: '5mb' });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Wine Inventory System Sidecar API')
    .setDescription(
      'ERPNext + NestJS AI Forecasting & MCP Gateway Sidecar REST API',
    )
    .setVersion('1.0.0')
    .addApiKey({ type: 'apiKey', name: 'x-api-key', in: 'header' }, 'x-api-key')
    .addApiKey(
      { type: 'apiKey', name: 'x-user-role', in: 'header' },
      'x-user-role',
    )
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  app.enableShutdownHooks();

  const port = Number(process.env.PORT || 3000);
  await app.listen(port, '0.0.0.0');
}

bootstrap();
