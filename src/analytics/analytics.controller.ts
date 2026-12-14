import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { PurchasingService } from '../purchasing/purchasing.service';
import { AnalyticsService } from './analytics.service';
import {
  AiInsightsReportDto,
  CreateDraftPoFromRecommendationDto,
  ForecastRequestDto,
  InsightsQueryDto,
  WineCategory,
} from './dto/analytics.dto';

interface AuthenticatedRequest extends Request {
  userRole?: Role;
}

@ApiTags('Analytics & AI Forecasting')
@ApiSecurity('x-api-key')
@ApiHeader({
  name: 'x-user-role',
  description: 'RBAC role (ADMIN, BUYER, CASHIER, ANALYST, AI_AGENT)',
  required: true,
})
@Controller('api/v1')
export class AnalyticsController {
  constructor(
    private readonly analyticsService: AnalyticsService,
    private readonly purchasingService: PurchasingService,
  ) {}

  @Get('analytics/insights')
  @Roles(Role.ADMIN, Role.BUYER, Role.ANALYST, Role.AI_AGENT)
  @ApiOperation({
    summary:
      'Generate AI inventory insights, stockout-censored demand forecasts, anomalies, and reorder recommendations',
  })
  async getInsights(
    @Query() query: InsightsQueryDto,
  ): Promise<AiInsightsReportDto> {
    return this.analyticsService.generateInsights(
      this.mapQueryToParams(query),
    );
  }

  @Get('reports/ai-insights')
  @Roles(Role.ADMIN, Role.BUYER, Role.ANALYST, Role.AI_AGENT)
  @ApiOperation({
    summary:
      'Alias report endpoint for AI inventory insights and forecasting',
  })
  async getAiInsightsReport(
    @Query() query: InsightsQueryDto,
  ): Promise<AiInsightsReportDto> {
    return this.analyticsService.generateInsights(
      this.mapQueryToParams(query),
    );
  }

  @Post('analytics/forecast')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.ADMIN, Role.BUYER, Role.ANALYST, Role.AI_AGENT)
  @ApiOperation({
    summary:
      'Run parameterized what-if AI demand forecast with seasonal multipliers',
  })
  async runForecast(
    @Body() dto: ForecastRequestDto,
  ): Promise<AiInsightsReportDto> {
    return this.analyticsService.generateInsights({
      horizonDays: dto.horizonDays,
      lookbackDays: dto.lookbackDays,
      seasonalMultipliers: dto.seasonalMultipliers,
      useLlm: dto.useLlm,
    });
  }

  @Post('analytics/draft-po')
  @Roles(Role.ADMIN, Role.BUYER, Role.AI_AGENT)
  @ApiOperation({
    summary:
      'Create a DRAFT purchase order directly from AI reorder recommendations',
  })
  async createDraftPo(
    @Body() dto: CreateDraftPoFromRecommendationDto,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const rawRole = req.headers['x-user-role'];
    const headerRole =
      typeof rawRole === 'string'
        ? (rawRole.trim().toUpperCase() as Role)
        : undefined;
    const userRole = req.userRole ?? headerRole ?? Role.BUYER;

    const po = await this.purchasingService.createPurchaseOrder(
      {
        supplierId: dto.supplierId,
        status: 'DRAFT',
        idempotencyKey: dto.idempotencyKey,
        notes: dto.notes,
        items: dto.items,
      },
      userRole,
    );

    if ((po as { deduplicated?: boolean }).deduplicated) {
      res.status(HttpStatus.OK);
    }
    return po;
  }

  private mapQueryToParams(query: InsightsQueryDto) {
    const seasonalMultipliers: Partial<Record<WineCategory, number>> = {};
    if (query.redMultiplier !== undefined) {
      seasonalMultipliers.Red = query.redMultiplier;
    }
    if (query.whiteMultiplier !== undefined) {
      seasonalMultipliers.White = query.whiteMultiplier;
    }
    if (query.sparklingMultiplier !== undefined) {
      seasonalMultipliers.Sparkling = query.sparklingMultiplier;
    }
    if (query.roseMultiplier !== undefined) {
      seasonalMultipliers.Rose = query.roseMultiplier;
    }

    return {
      horizonDays: query.horizonDays,
      lookbackDays: query.lookbackDays,
      seasonalMultipliers,
    };
  }
}
