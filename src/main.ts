import 'dotenv/config';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as express from 'express';
import helmet from 'helmet';
import { join } from 'path';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const logger = new Logger('Bootstrap');

  // HTTP Security Headers (relaxed CSP for Tailwind/Chart.js CDN in demo dashboard)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  // CORS & Payload Size Limits (5MB max for batch CSV imports)
  app.enableCors({
    origin: process.env.CORS_ORIGIN || '*',
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'x-api-key',
      'x-user-role',
      'x-actor-name',
      'x-request-id',
    ],
  });
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true, limit: '5mb' }));

  // Global DTO ValidationPipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // Serve Interactive Web Dashboard from public/
  app.useStaticAssets(join(__dirname, '..', 'public'));

  // Swagger / OpenAPI Documentation (/api/docs)
  const config = new DocumentBuilder()
    .setTitle('Wine Inventory System API')
    .setDescription(
      'Enterprise Wine Inventory System (NestJS + PostgreSQL 16 + AI Intelligence + MCP Server). Default demo API Key: `gourmet-demo-key-2026`.',
    )
    .setVersion('1.0.0')
    .addApiKey({ type: 'apiKey', name: 'x-api-key', in: 'header' }, 'api-key')
    .addApiKey(
      {
        type: 'apiKey',
        name: 'x-user-role',
        in: 'header',
        description: 'ADMIN | BUYER | CASHIER | ANALYST | AI_AGENT',
      },
      'user-role',
    )
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  const port = Number(process.env.PORT || 3000);
  await app.listen(port);
  logger.log(`Wine Inventory System running on http://localhost:${port}`);
  logger.log(`Swagger UI: http://localhost:${port}/api/docs`);
  logger.log(`MCP Server: POST http://localhost:${port}/mcp`);
}

bootstrap();
