import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpStatus,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import type { RequestWithContext } from '../common/guards/api-key-rbac.guard';
import {
  CreatePurchaseOrderDto,
  CreatePurchaseReceiptDto,
  PurchaseOrderDto,
  PurchaseReceiptDto,
  QueryPurchaseOrdersDto,
  QueryPurchaseReceiptsDto,
  SupplierDto,
  SupplierInflowQueryDto,
  SupplierInflowReportDto,
} from './dto/purchasing.dto';
import { PurchasingService } from './purchasing.service';

@ApiTags('Purchasing & Supplier Inflow')
@ApiSecurity('x-api-key')
@ApiSecurity('x-user-role')
@Controller('api/v1')
export class PurchasingController {
  constructor(private readonly purchasingService: PurchasingService) {}

  @Get('purchasing/suppliers')
  @Roles(Role.ADMIN, Role.BUYER, Role.ANALYST, Role.AI_AGENT)
  @ApiOperation({ summary: 'List wine suppliers' })
  async listSuppliers(): Promise<{ suppliers: SupplierDto[] }> {
    return this.purchasingService.listSuppliers();
  }

  @Get('purchasing/orders')
  @Roles(Role.ADMIN, Role.BUYER, Role.ANALYST, Role.AI_AGENT)
  @ApiOperation({ summary: 'List purchase orders with line items' })
  async listOrders(@Query() query: QueryPurchaseOrdersDto) {
    return this.purchasingService.listOrders(query);
  }

  @Post('purchasing/orders')
  @Roles(Role.ADMIN, Role.BUYER, Role.AI_AGENT)
  @ApiOperation({
    summary: 'Create a purchase order (AI_AGENT restricted to DRAFT only)',
  })
  async createOrder(
    @Body() dto: CreatePurchaseOrderDto,
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PurchaseOrderDto> {
    const role = req.userRole;
    let effectiveDto = dto;
    if (role === Role.AI_AGENT) {
      if (dto.status && dto.status !== 'DRAFT') {
        throw new ForbiddenException(
          'AI_AGENT may only create DRAFT purchase orders',
        );
      }
      effectiveDto = { ...dto, status: 'DRAFT' };
    }

    const po = await this.purchasingService.createPurchaseOrder(
      effectiveDto,
      role || 'USER',
    );
    res.status(po.deduplicated ? HttpStatus.OK : HttpStatus.CREATED);
    return po;
  }

  @Get('purchasing/receipts')
  @Roles(Role.ADMIN, Role.BUYER, Role.ANALYST, Role.AI_AGENT)
  @ApiOperation({ summary: 'List goods received notes (purchase receipts)' })
  async listReceipts(@Query() query: QueryPurchaseReceiptsDto) {
    return this.purchasingService.listReceipts(query);
  }

  @Post('purchasing/receipts')
  @Roles(Role.ADMIN, Role.BUYER)
  @ApiOperation({
    summary:
      'Receive purchase order lines atomically (updates stock_qty and Moving Average WAC)',
  })
  async createReceipt(
    @Body() dto: CreatePurchaseReceiptDto,
    @Req() req: RequestWithContext,
  ): Promise<PurchaseReceiptDto> {
    return this.purchasingService.createPurchaseReceipt(
      dto,
      req.userRole || 'USER',
    );
  }

  @Get('reports/supplier-inflow')
  @Roles(Role.ADMIN, Role.BUYER, Role.ANALYST, Role.AI_AGENT)
  @ApiOperation({ summary: 'Get Supplier Inflow Analysis report' })
  async getSupplierInflowReport(
    @Query() query: SupplierInflowQueryDto,
  ): Promise<SupplierInflowReportDto> {
    return this.purchasingService.getSupplierInflowReport(query.months ?? 6);
  }
}
