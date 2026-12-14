import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export const CUSTOMER_SEGMENTS = [
  'Retail',
  'VIP',
  'Restaurant',
  'Wholesale',
] as const;
export type CustomerSegment = (typeof CUSTOMER_SEGMENTS)[number];

export const PAYMENT_STATUSES = ['PENDING', 'PAID', 'REFUNDED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export class CreateCustomerDto {
  @ApiPropertyOptional({ example: 'CUST-0099' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  customer_code?: string;

  @ApiProperty({ example: 'Le Petit Bistro' })
  @IsString()
  @MaxLength(160)
  name!: string;

  @ApiPropertyOptional({ example: 'orders@lepetitbistro.hk' })
  @IsOptional()
  @IsEmail()
  @MaxLength(160)
  email?: string;

  @ApiPropertyOptional({ enum: CUSTOMER_SEGMENTS, default: 'Retail' })
  @IsOptional()
  @IsIn(CUSTOMER_SEGMENTS)
  segment?: CustomerSegment;
}

export class SalesOrderItemInputDto {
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

  @ApiProperty({ example: 2 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity!: number;

  @ApiPropertyOptional({ example: 148.0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unit_selling_price?: number;
}

export class CreateSalesOrderDto {
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  customer_id!: number;

  @ApiPropertyOptional({ enum: ['PENDING', 'PAID'], default: 'PAID' })
  @IsOptional()
  @IsIn(['PENDING', 'PAID'])
  payment_status?: 'PENDING' | 'PAID';

  @ApiPropertyOptional({ example: 'CARD', default: 'CARD' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  payment_method?: string;

  @ApiPropertyOptional({ example: '2026-12-14T10:30:00Z' })
  @IsOptional()
  @IsISO8601()
  transaction_timestamp?: string;

  @ApiProperty({ type: [SalesOrderItemInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SalesOrderItemInputDto)
  items!: SalesOrderItemInputDto[];
}

export class UpdatePaymentStatusDto {
  @ApiProperty({ enum: PAYMENT_STATUSES, example: 'REFUNDED' })
  @IsIn(PAYMENT_STATUSES)
  payment_status!: PaymentStatus;
}
