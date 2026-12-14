import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type { WineCategory } from '../../items/dto/item.dto';

export type PaymentStatus = 'PENDING' | 'PAID' | 'REFUNDED';

export interface SalesInvoiceItemDto {
  sku: string;
  wineName?: string;
  qty: number;
  sellingPrice: number;
  unitCostAtSale?: number;
  lineTotal: number;
  remainingStockQty?: number;
}

export interface SalesInvoiceDto {
  id: number;
  invoiceNumber: string;
  customerId: string;
  paymentStatus: PaymentStatus;
  totalAmount: number;
  soldAt: string;
  refundedAt: string | null;
  createdBy: string;
  items: SalesInvoiceItemDto[];
  createdAt: string;
  updatedAt: string;
}

export interface UpdateInvoiceStatusResultDto extends SalesInvoiceDto {
  stockRestored: boolean;
  idempotentReplay: boolean;
}

export interface DailySalesTrendDto {
  saleDate: string;
  unitsSold: number;
  revenue: number;
}

export interface TopSellingWineDto {
  sku: string;
  wineName: string;
  category: WineCategory;
  unitsSold: number;
  revenue: number;
}

export interface RevenueByCategoryDto {
  category: WineCategory;
  unitsSold: number;
  revenue: number;
  revenueSharePct: number;
}

export interface DailySalesReportDto {
  generatedAt: string;
  periodDays: number;
  totalUnitsSold: number;
  totalRevenue: number;
  totalCogs: number;
  grossMargin: number;
  dailyTrend: DailySalesTrendDto[];
  topSellingWines: TopSellingWineDto[];
  revenueByCategory: RevenueByCategoryDto[];
}

export class QuerySalesInvoicesDto {
  @ApiPropertyOptional({ enum: ['PENDING', 'PAID', 'REFUNDED'] })
  @IsOptional()
  @IsIn(['PENDING', 'PAID', 'REFUNDED'])
  paymentStatus?: PaymentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  customerId?: string;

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

export class CreateSalesInvoiceItemDto {
  @ApiProperty({ example: 'WINE-RED-001' })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  sku!: string;

  @ApiProperty({ example: 2, minimum: 1 })
  @IsInt()
  @Min(1)
  qty!: number;

  @ApiPropertyOptional({ example: 120.0, minimum: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  sellingPrice?: number;
}

export class CreateSalesInvoiceDto {
  @ApiProperty({ example: 'CUST-WALKIN' })
  @IsString()
  @Length(1, 64)
  customerId!: string;

  @ApiPropertyOptional({ enum: ['PENDING', 'PAID'], default: 'PAID' })
  @IsOptional()
  @IsIn(['PENDING', 'PAID'])
  paymentStatus?: 'PENDING' | 'PAID';

  @ApiPropertyOptional({ example: '2026-12-14T03:15:00.000Z' })
  @IsOptional()
  @IsISO8601()
  soldAt?: string;

  @ApiProperty({ type: [CreateSalesInvoiceItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateSalesInvoiceItemDto)
  items!: CreateSalesInvoiceItemDto[];
}

export class UpdateInvoiceStatusDto {
  @ApiProperty({ enum: ['PENDING', 'PAID', 'REFUNDED'] })
  @IsIn(['PENDING', 'PAID', 'REFUNDED'])
  paymentStatus!: PaymentStatus;
}

export class DailySalesQueryDto {
  @ApiPropertyOptional({ default: 30, minimum: 1, maximum: 365 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  days?: number;
}
