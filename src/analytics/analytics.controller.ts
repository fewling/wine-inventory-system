import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/auth.guard';
import {
  CreateDraftPoFromRecommendationDto,
  RunInsightsDto,
} from './analytics.dto';
import { AnalyticsService } from './analytics.service';

@ApiTags('AI Analytics')
@ApiSecurity('api-key')
@Controller('api/analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Post('insights')
  @Roles('ADMIN', 'BUYER', 'ANALYST', 'AI_AGENT')
  @ApiOperation({
    summary:
      'Run AI demand forecast, stockout risk, slow-mover, and anomaly analysis',
  })
  runInsights(@Body() dto: RunInsightsDto) {
    return this.analyticsService.runInsights(dto || {});
  }

  @Get('restock-alerts')
  @ApiOperation({
    summary: 'Get restocking alerts and forecast insights with default parameters',
  })
  getRestockAlerts() {
    return this.analyticsService.runInsights({});
  }

  @Post('recommendations/create-po')
  @Roles('ADMIN', 'BUYER', 'AI_AGENT')
  @ApiOperation({
    summary:
      'Create a DRAFT purchase order from AI restocking recommendations (idempotent)',
  })
  createDraftPo(
    @Body() dto: CreateDraftPoFromRecommendationDto,
    @Req() req: any,
  ) {
    const actor = req?.actor || 'USER:buyer';
    return this.analyticsService.createDraftPoFromRecommendation(dto, actor);
  }
}
