import { Module } from '@nestjs/common';
import { AnalyticsModule } from '../analytics/analytics.module';
import { SalesModule } from '../sales/sales.module';
import { McpController } from './mcp.controller';

@Module({
  imports: [SalesModule, AnalyticsModule],
  controllers: [McpController],
})
export class McpModule {}
