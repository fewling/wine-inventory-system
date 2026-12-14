import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AnalyticsModule } from './analytics/analytics.module';
import { ApiKeyRbacGuard } from './common/auth.guard';
import { PgExceptionFilter } from './common/pg-exception.filter';
import { RequestLoggerMiddleware } from './common/request-logger.middleware';
import { DatabaseModule } from './database/database.module';
import { HealthController } from './health.controller';
import { ItemsModule } from './items/items.module';
import { McpModule } from './mcp/mcp.module';
import { PurchasingModule } from './purchasing/purchasing.module';
import { SalesModule } from './sales/sales.module';

@Module({
  imports: [
    ThrottlerModule.forRoot([
      {
        ttl: 60000,
        limit: 120,
      },
    ]),
    DatabaseModule,
    ItemsModule,
    PurchasingModule,
    SalesModule,
    AnalyticsModule,
    McpModule,
  ],
  controllers: [HealthController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: ApiKeyRbacGuard,
    },
    {
      provide: APP_FILTER,
      useClass: PgExceptionFilter,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware).forRoutes('*');
  }
}
