import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const WINE_CATEGORIES = ['Red', 'White', 'Sparkling', 'Rose'] as const;
export type WineCategory = (typeof WINE_CATEGORIES)[number];

export class ListItemsQueryDto {
  @ApiPropertyOptional({ description: 'Search across SKU, wine name, region, or category' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ enum: WINE_CATEGORIES, description: 'Filter by wine category' })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({ description: 'Filter by wine region (partial match)' })
  @IsOptional()
  @IsString()
  region?: string;

  @ApiPropertyOptional({ description: "Filter to low-stock items when set to 'true'", example: 'true' })
  @IsOptional()
  @IsString()
  lowStock?: string;

  @ApiPropertyOptional({ description: "Filter active items only (default 'true')", example: 'true' })
  @IsOptional()
  @IsString()
  activeOnly?: string;

  @ApiPropertyOptional({
    enum: [
      'sku',
      'wine_name',
      'vintage_year',
      'category',
      'unit_cost',
      'selling_price',
      'current_stock',
      'reorder_level',
    ],
    default: 'sku',
  })
  @IsOptional()
  @IsString()
  sortBy?: string;

  @ApiPropertyOptional({ enum: ['ASC', 'DESC'], default: 'ASC' })
  @IsOptional()
  @IsString()
  sortOrder?: string;
}

export class CreateWineDto {
  @ApiProperty({ example: 'WINE-FR-099', maxLength: 32 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  sku: string;

  @ApiProperty({ example: 'Chateau Margaux Grand Vin', maxLength: 200 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  wine_name: string;

  @ApiProperty({ example: 2019, minimum: 1900, maximum: 2100 })
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2100)
  vintage_year: number;

  @ApiProperty({ example: 'Bordeaux, France', maxLength: 120 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  region: string;

  @ApiProperty({ enum: WINE_CATEGORIES, example: 'Red' })
  @IsIn(WINE_CATEGORIES)
  category: WineCategory;

  @ApiProperty({ example: 42.5, minimum: 0 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unit_cost: number;

  @ApiProperty({ example: 89.0, minimum: 0 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  selling_price: number;

  @ApiPropertyOptional({ example: 12, default: 12, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  reorder_level?: number;

  @ApiPropertyOptional({
    example: 24,
    default: 0,
    minimum: 0,
    description: 'Initial opening stock recorded via an INFLOW stock_movement ledger entry',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  initial_stock?: number;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  preferred_supplier_id?: number;

  @ApiPropertyOptional({ example: 7, default: 7, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  lead_time_days?: number;
}

export class UpdateWineDto {
  @ApiPropertyOptional({ example: 'WINE-FR-099', maxLength: 32 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  sku?: string;

  @ApiPropertyOptional({ example: 'Chateau Margaux Grand Vin', maxLength: 200 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  wine_name?: string;

  @ApiPropertyOptional({ example: 2019, minimum: 1900, maximum: 2100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2100)
  vintage_year?: number;

  @ApiPropertyOptional({ example: 'Bordeaux, France', maxLength: 120 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  region?: string;

  @ApiPropertyOptional({ enum: WINE_CATEGORIES })
  @IsOptional()
  @IsIn(WINE_CATEGORIES)
  category?: WineCategory;

  @ApiPropertyOptional({ example: 45.0, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unit_cost?: number;

  @ApiPropertyOptional({ example: 95.0, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  selling_price?: number;

  @ApiPropertyOptional({ example: 15, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  reorder_level?: number;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  preferred_supplier_id?: number | null;

  @ApiPropertyOptional({ example: 10, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  lead_time_days?: number;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class ImportCsvDto {
  @ApiProperty({
    description:
      'CSV text with columns: sku,wine_name,vintage_year,region,category,unit_cost,selling_price,reorder_level,initial_stock',
    example:
      'sku,wine_name,vintage_year,region,category,unit_cost,selling_price,reorder_level,initial_stock\nWINE-CSV-001,Barolo Riserva,2018,Piedmont Italy,Red,35.00,72.00,10,12',
  })
  @IsString()
  @IsNotEmpty()
  csv: string;
}
