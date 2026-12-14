import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class SeasonalMultipliersDto {
  @ApiPropertyOptional({ example: 1.15, default: 1.15 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(5)
  Red?: number;

  @ApiPropertyOptional({ example: 1.0, default: 1.0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(5)
  White?: number;

  @ApiPropertyOptional({ example: 1.35, default: 1.35 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(5)
  Sparkling?: number;

  @ApiPropertyOptional({ example: 0.9, default: 0.9 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(5)
  Rose?: number;
}

export class RunInsightsDto {
  @ApiPropertyOptional({ example: 30, default: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  horizonDays?: number;

  @ApiPropertyOptional({ type: SeasonalMultipliersDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SeasonalMultipliersDto)
  seasonalMultipliers?: SeasonalMultipliersDto;
}

export class DraftPoItemDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  wine_id?: number;

  @ApiPropertyOptional({ example: 'WINE-RED-001' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  sku?: string;

  @ApiProperty({ example: 24 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity_ordered!: number;

  @ApiPropertyOptional({ example: 62.5 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unit_purchase_cost?: number;
}

export class CreateDraftPoFromRecommendationDto {
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  supplier_id!: number;

  @ApiPropertyOptional({ example: 'ai-rec-2026-12-14-sup1' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  idempotency_key?: string;

  @ApiPropertyOptional({
    example: 'Auto-drafted from AI restocking recommendation',
  })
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
