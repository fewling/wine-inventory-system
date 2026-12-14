import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export type PurchaseOrderStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'PARTIALLY_RECEIVED'
  | 'COMPLETED'
  | 'CANCELLED';

export interface SupplierDto {
  id: number;
  supplierCode: string;
  supplierName: string;
  contactEmail: string | null;
  defaultLeadTimeDays: number;
}

export interface PurchaseOrderItemDto {
  sku: string;
  orderedQty: number;
  receivedQty: number;
  unitCost: number;
}

export interface PurchaseOrderDto {
  id: number;
  poNumber: string;
  supplierId: number;
  supplierCode: string;
  supplierName: string;
  status: PurchaseOrderStatus;
  orderDate: string;
  expectedDate: string | null;
  totalCost: number;
  createdBy: string;
  idempotencyKey: string | null;
  deduplicated: boolean;
  notes: string | null;
  items: PurchaseOrderItemDto[];
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseReceiptItemDto {
  sku: string;
  receivedQty: number;
  unitCost: number;
  wacBefore: number;
  wacAfter: number;
  newStockQty?: number;
}

export interface PurchaseReceiptDto {
  id: number;
  grnNumber: string;
  purchaseOrderId: number;
  poNumber: string;
  poStatus?: PurchaseOrderStatus;
  supplierId: number;
  supplierName: string;
  receivedDate: string;
  totalReceivedCost: number;
  notes: string | null;
  createdBy: string;
  items: PurchaseReceiptItemDto[];
  createdAt: string;
}

export interface MonthlyInflowVolumeDto {
  month: string;
  receiptCount: number;
  totalUnitsReceived: number;
  totalExpenditure: number;
}

export interface TopSupplierInflowDto {
  supplierId: number;
  supplierCode: string;
  supplierName: string;
  receiptCount: number;
  totalUnitsReceived: number;
  totalExpenditure: number;
}

export interface SupplierInflowReportDto {
  generatedAt: string;
  periodMonths: number;
  totalUnitsReceived: number;
  totalExpenditure: number;
  monthlyVolume: MonthlyInflowVolumeDto[];
  topSuppliers: TopSupplierInflowDto[];
}

export class QueryPurchaseOrdersDto {
  @ApiPropertyOptional({
    enum: ['DRAFT', 'SUBMITTED', 'PARTIALLY_RECEIVED', 'COMPLETED', 'CANCELLED'],
  })
  @IsOptional()
  @IsIn(['DRAFT', 'SUBMITTED', 'PARTIALLY_RECEIVED', 'COMPLETED', 'CANCELLED'])
  status?: PurchaseOrderStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  supplierId?: number;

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

export class CreatePurchaseOrderItemDto {
  @ApiProperty({ example: 'WINE-RED-001' })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  sku!: string;

  @ApiProperty({ example: 20, minimum: 1 })
  @IsInt()
  @Min(1)
  orderedQty!: number;

  @ApiPropertyOptional({ example: 65.0, minimum: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  unitCost?: number;
}

export class CreatePurchaseOrderDto {
  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1)
  supplierId!: number;

  @ApiPropertyOptional({ example: '2026-12-24' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'expectedDate must be YYYY-MM-DD',
  })
  expectedDate?: string;

  @ApiPropertyOptional({ enum: ['DRAFT', 'SUBMITTED'], default: 'SUBMITTED' })
  @IsOptional()
  @IsIn(['DRAFT', 'SUBMITTED'])
  status?: 'DRAFT' | 'SUBMITTED';

  @ApiPropertyOptional({ maxLength: 128 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  idempotencyKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiProperty({ type: [CreatePurchaseOrderItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreatePurchaseOrderItemDto)
  items!: CreatePurchaseOrderItemDto[];
}

export class QueryPurchaseReceiptsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  purchaseOrderId?: number;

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

export class CreatePurchaseReceiptItemDto {
  @ApiProperty({ example: 'WINE-RED-001' })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  sku!: string;

  @ApiProperty({ example: 10, minimum: 1 })
  @IsInt()
  @Min(1)
  receivedQty!: number;

  @ApiPropertyOptional({ example: 70.0, minimum: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  unitCost?: number;
}

export class CreatePurchaseReceiptDto {
  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1)
  purchaseOrderId!: number;

  @ApiPropertyOptional({ example: '2026-12-14' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'receivedDate must be YYYY-MM-DD',
  })
  receivedDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiProperty({ type: [CreatePurchaseReceiptItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreatePurchaseReceiptItemDto)
  items!: CreatePurchaseReceiptItemDto[];
}

export class SupplierInflowQueryDto {
  @ApiPropertyOptional({ default: 6, minimum: 1, maximum: 24 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(24)
  months?: number;
}
