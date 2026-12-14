import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreateSupplierDto {
  @ApiProperty({ example: 'SUP-IT-02', maxLength: 32 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  supplier_code: string;

  @ApiProperty({ example: 'Toscana Fine Wines SRL', maxLength: 160 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name: string;

  @ApiPropertyOptional({ example: 'orders@toscanawines.it', maxLength: 160 })
  @IsOptional()
  @IsEmail()
  @MaxLength(160)
  contact_email?: string;

  @ApiProperty({ example: 'Italy', maxLength: 80 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  country: string;

  @ApiPropertyOptional({ example: 10, default: 7, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  default_lead_time_days?: number;
}

export class CreatePurchaseOrderItemDto {
  @ApiPropertyOptional({ example: 1, description: 'Wine ID (required if sku omitted)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  wine_id?: number;

  @ApiPropertyOptional({ example: 'WINE-FR-001', description: 'Wine SKU (resolved to wine_id if supplied)' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  sku?: string;

  @ApiProperty({ example: 24, minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity_ordered: number;

  @ApiProperty({ example: 38.5, minimum: 0 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unit_purchase_cost: number;
}

export class CreatePurchaseOrderDto {
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  supplier_id: number;

  @ApiPropertyOptional({ enum: ['DRAFT', 'APPROVED'], default: 'APPROVED' })
  @IsOptional()
  @IsIn(['DRAFT', 'APPROVED'])
  status?: 'DRAFT' | 'APPROVED';

  @ApiPropertyOptional({ example: '2026-12-28' })
  @IsOptional()
  @IsDateString()
  expected_date?: string;

  @ApiPropertyOptional({ example: 'Holiday restock order' })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ example: 'po-restock-2026-12-001', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  idempotency_key?: string;

  @ApiProperty({ type: [CreatePurchaseOrderItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreatePurchaseOrderItemDto)
  items: CreatePurchaseOrderItemDto[];
}

export class ReceivePurchaseOrderItemDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  wine_id?: number;

  @ApiPropertyOptional({ example: 'WINE-FR-001' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  sku?: string;

  @ApiProperty({ example: 12, minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity_received: number;

  @ApiPropertyOptional({
    example: 40.0,
    minimum: 0,
    description: 'Optional actual landed cost; defaults to PO unit_purchase_cost',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unit_purchase_cost?: number;
}

export class ReceivePurchaseOrderDto {
  @ApiPropertyOptional({ example: '2026-12-14' })
  @IsOptional()
  @IsDateString()
  receiving_date?: string;

  @ApiPropertyOptional({
    type: [ReceivePurchaseOrderItemDto],
    description: 'Omit to receive all remaining unreceived quantities on the PO',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReceivePurchaseOrderItemDto)
  items?: ReceivePurchaseOrderItemDto[];
}
