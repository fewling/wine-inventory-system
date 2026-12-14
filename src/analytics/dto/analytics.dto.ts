import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export type WineCategory = 'Red' | 'White' | 'Sparkling' | 'Rose';

export class SeasonalMultipliersDto {
  @ApiPropertyOptional({ minimum: 0.1, maximum: 5.0, default: 1.0 })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(5.0)
  Red?: number;

  @ApiPropertyOptional({ minimum: 0.1, maximum: 5.0, default: 1.0 })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(5.0)
  White?: number;

  @ApiPropertyOptional({ minimum: 0.1, maximum: 5.0, default: 1.0 })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(5.0)
  Sparkling?: number;

  @ApiPropertyOptional({ minimum: 0.1, maximum: 5.0, default: 1.0 })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(5.0)
  Rose?: number;
}

export class InsightsQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 90, default: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  horizonDays?: number;

  @ApiPropertyOptional({ minimum: 7, maximum: 365, default: 90 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(365)
  lookbackDays?: number;

  @ApiPropertyOptional({ minimum: 0.1, maximum: 5.0, default: 1.0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(5.0)
  redMultiplier?: number;

  @ApiPropertyOptional({ minimum: 0.1, maximum: 5.0, default: 1.0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(5.0)
  whiteMultiplier?: number;

  @ApiPropertyOptional({ minimum: 0.1, maximum: 5.0, default: 1.0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(5.0)
  sparklingMultiplier?: number;

  @ApiPropertyOptional({ minimum: 0.1, maximum: 5.0, default: 1.0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(5.0)
  roseMultiplier?: number;
}

export class ForecastRequestDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 90, default: 30 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  horizonDays?: number;

  @ApiPropertyOptional({ minimum: 7, maximum: 365, default: 90 })
  @IsOptional()
  @IsInt()
  @Min(7)
  @Max(365)
  lookbackDays?: number;

  @ApiPropertyOptional({ type: SeasonalMultipliersDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SeasonalMultipliersDto)
  seasonalMultipliers?: SeasonalMultipliersDto;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  useLlm?: boolean;
}

export class DraftPoItemDto {
  @ApiProperty({ example: 'WINE-RED-001' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  sku!: string;

  @ApiProperty({ minimum: 1, example: 20 })
  @IsInt()
  @Min(1)
  orderedQty!: number;

  @ApiPropertyOptional({ minimum: 0, example: 65.0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  unitCost?: number;
}

export class CreateDraftPoFromRecommendationDto {
  @ApiProperty({ minimum: 1, example: 1 })
  @IsInt()
  @Min(1)
  supplierId!: number;

  @ApiPropertyOptional({ maxLength: 128 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  idempotencyKey?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @ApiProperty({ type: [DraftPoItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => DraftPoItemDto)
  items!: DraftPoItemDto[];
}

export type StockoutRiskLevel = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export interface SkuForecastDto {
  sku: string;
  wineName: string;
  category: WineCategory;
  currentStock: number;
  reorderLevel: number;
  leadTimeDays: number;
  totalUnitsSold90d: number;
  stockoutDaysDetected: number;
  stockoutCensored: boolean;
  rawAvgDailyDemand: number;
  adjustedAvgDailyDemand: number;
  seasonalMultiplier: number;
  forecastDailyDemand: number;
  forecast30dDemand: number;
  daysOfSupply: number;
  stockoutRisk: StockoutRiskLevel;
  isSlowMoving: boolean;
}

export interface RestockingAlertDto {
  sku: string;
  wineName: string;
  category: WineCategory;
  currentStock: number;
  daysOfSupply: number;
  leadTimeDays: number;
  stockoutRisk: 'CRITICAL' | 'HIGH';
  stockoutCensored: boolean;
}

export interface SlowMovingWineDto {
  sku: string;
  wineName: string;
  category: WineCategory;
  stockQty: number;
  totalUnitsSold90d: number;
  daysOfSupply: number;
  tiedUpCapital: number;
}

export interface SalesAnomalyDto {
  sku: string;
  wineName: string;
  category: WineCategory;
  date: string;
  unitsSold: number;
  baselineMean: number;
  stdDev: number;
  zScore: number;
  severity: 'HIGH' | 'MEDIUM';
}

export interface ReorderRecommendationDto {
  sku: string;
  wineName: string;
  category: WineCategory;
  recommendedQty: number;
  preferredSupplierId: number;
  preferredSupplierName: string;
  estimatedUnitCost: number;
  estimatedTotalCost: number;
  urgency: 'CRITICAL' | 'HIGH';
  reason: string;
}

export interface AiInsightsReportDto {
  generatedAt: string;
  horizonDays: number;
  lookbackDays: number;
  seasonalMultipliers: Record<WineCategory, number>;
  llmProvider: 'gemini' | 'openai' | 'deterministic';
  executiveNarrative: string;
  summary: {
    totalSkus: number;
    criticalOrHighRiskCount: number;
    stockoutCensoredCount: number;
    slowMovingCount: number;
    anomalyCount: number;
    recommendedPoCount: number;
  };
  forecasts: SkuForecastDto[];
  restockingAlerts: RestockingAlertDto[];
  slowMovingWines: SlowMovingWineDto[];
  anomalies: SalesAnomalyDto[];
  reorderRecommendations: ReorderRecommendationDto[];
}
