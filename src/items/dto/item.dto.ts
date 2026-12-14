import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export type WineCategory = 'Red' | 'White' | 'Sparkling' | 'Rose';

export const WINE_CATEGORIES: readonly WineCategory[] = [
  'Red',
  'White',
  'Sparkling',
  'Rose',
];

export class WineItemDto {
  id!: number;
  sku!: string;
  wineName!: string;
  vintageYear!: number;
  region!: string;
  category!: WineCategory;
  unitCost!: number;
  sellingPrice!: number;
  stockQty!: number;
  reorderLevel!: number;
  leadTimeDays!: number;
  isActive!: boolean;
  isLowStock!: boolean;
  createdAt!: string;
  updatedAt!: string;
}

export class StockLedgerEntryDto {
  id!: number;
  sku!: string;
  voucherType!: string;
  voucherNo!: string;
  qtyDelta!: number;
  qtyAfter!: number;
  unitCost!: number;
  valuationRateAfter!: number;
  postingAt!: string;
}

export class WineProfileDto extends WineItemDto {
  recentLedger!: StockLedgerEntryDto[];
}

export class QueryItemsDto {
  @ApiPropertyOptional({ enum: WINE_CATEGORIES })
  @IsOptional()
  @IsIn(WINE_CATEGORIES)
  category?: WineCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(128)
  search?: string;

  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @IsOptional()
  @IsIn(['true', 'false'])
  lowStockOnly?: 'true' | 'false';

  @ApiPropertyOptional({ enum: ['true', 'false'], default: 'true' })
  @IsOptional()
  @IsIn(['true', 'false'])
  activeOnly?: 'true' | 'false';

  @ApiPropertyOptional({
    enum: [
      'sku',
      'wine_name',
      'vintage_year',
      'unit_cost',
      'selling_price',
      'stock_qty',
    ],
    default: 'sku',
  })
  @IsOptional()
  @IsIn([
    'sku',
    'wine_name',
    'vintage_year',
    'unit_cost',
    'selling_price',
    'stock_qty',
  ])
  sortBy?: string;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({ default: 0, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

export class CreateItemDto {
  @ApiProperty({ example: 'WINE-RED-010' })
  @IsString()
  @Matches(/^[A-Za-z0-9._][A-Za-z0-9._-]{1,63}$/, {
    message:
      'sku must be 2..64 alphanumeric/._- characters and cannot start with -',
  })
  sku!: string;

  @ApiProperty({ example: 'Opus One Proprietary Red' })
  @IsString()
  @Length(2, 255)
  wineName!: string;

  @ApiProperty({ example: 2020, minimum: 1900, maximum: 2100 })
  @IsInt()
  @Min(1900)
  @Max(2100)
  vintageYear!: number;

  @ApiProperty({ example: 'Napa Valley' })
  @IsString()
  @Length(1, 128)
  region!: string;

  @ApiProperty({ enum: WINE_CATEGORIES, example: 'Red' })
  @IsIn(WINE_CATEGORIES)
  category!: WineCategory;

  @ApiProperty({ example: 180.0, minimum: 0 })
  @IsNumber()
  @Min(0)
  unitCost!: number;

  @ApiProperty({ example: 350.0, minimum: 0 })
  @IsNumber()
  @Min(0)
  sellingPrice!: number;

  @ApiPropertyOptional({ example: 12, minimum: 0, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  stockQty?: number;

  @ApiPropertyOptional({ example: 10, minimum: 0, default: 10 })
  @IsOptional()
  @IsInt()
  @Min(0)
  reorderLevel?: number;

  @ApiPropertyOptional({ example: 7, minimum: 1, default: 7 })
  @IsOptional()
  @IsInt()
  @Min(1)
  leadTimeDays?: number;
}

export class UpdateItemDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(2, 255)
  wineName?: string;

  @ApiPropertyOptional({ minimum: 1900, maximum: 2100 })
  @IsOptional()
  @IsInt()
  @Min(1900)
  @Max(2100)
  vintageYear?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(1, 128)
  region?: string;

  @ApiPropertyOptional({ enum: WINE_CATEGORIES })
  @IsOptional()
  @IsIn(WINE_CATEGORIES)
  category?: WineCategory;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  sellingPrice?: number;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  reorderLevel?: number;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  leadTimeDays?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ImportCsvDto {
  @ApiPropertyOptional({
    description: 'Raw CSV string when submitting application/json',
  })
  @IsOptional()
  @IsString()
  csvContent?: string;
}

export interface ImportCsvErrorDto {
  row: number;
  sku?: string;
  error: string;
}

export interface ImportCsvResultDto {
  totalRows: number;
  imported: number;
  updated: number;
  rejected: number;
  sanitizedCount: number;
  errors: ImportCsvErrorDto[];
}

export interface InventoryCategorySummaryDto {
  category: WineCategory;
  skuCount: number;
  totalUnits: number;
  costValuation: number;
  retailValuation: number;
  lowStockCount: number;
}

export interface InventorySummaryReportDto {
  generatedAt: string;
  totalActiveSkus: number;
  totalUnits: number;
  totalCostValuation: number;
  totalRetailValuation: number;
  lowStockSkusCount: number;
  byCategory: InventoryCategorySummaryDto[];
}
