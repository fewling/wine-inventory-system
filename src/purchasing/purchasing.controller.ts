import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/auth.guard';
import {
  CreatePurchaseOrderDto,
  CreateSupplierDto,
  ReceivePurchaseOrderDto,
} from './purchasing.dto';
import { PurchasingService } from './purchasing.service';

@ApiTags('Purchasing & Stock Inflow')
@ApiSecurity('api-key')
@Controller('api/purchasing')
export class PurchasingController {
  constructor(private readonly purchasingService: PurchasingService) {}

  @Get('suppliers')
  @ApiOperation({ summary: 'List all wine suppliers' })
  listSuppliers() {
    return this.purchasingService.listSuppliers();
  }

  @Post('suppliers')
  @Roles('ADMIN', 'BUYER')
  @ApiOperation({ summary: 'Create a new wine supplier' })
  createSupplier(@Body() dto: CreateSupplierDto) {
    return this.purchasingService.createSupplier(dto);
  }

  @Get('orders')
  @ApiOperation({
    summary: 'List purchase orders with supplier name and line items JSON',
  })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'supplier_id', required: false, type: Number })
  listOrders(
    @Query('status') status?: string,
    @Query('supplier_id') supplierId?: string,
  ) {
    const parsedSupplierId = supplierId ? Number.parseInt(supplierId, 10) : undefined;
    return this.purchasingService.listOrders({
      status,
      supplierId: Number.isFinite(parsedSupplierId) ? parsedSupplierId : undefined,
    });
  }

  @Get('orders/:id')
  @ApiOperation({ summary: 'Get a purchase order with line items and GRNs' })
  getOrderById(@Param('id', ParseIntPipe) id: number) {
    return this.purchasingService.getOrderById(id);
  }

  @Post('orders')
  @Roles('ADMIN', 'BUYER', 'AI_AGENT')
  @ApiOperation({
    summary:
      'Create a purchase order with idempotency_key deduplication and SKU resolution',
  })
  createOrder(@Body() dto: CreatePurchaseOrderDto, @Req() req: any) {
    return this.purchasingService.createOrder(dto, req.actor || 'USER:buyer');
  }

  @Post('orders/:id/receive')
  @Roles('ADMIN', 'BUYER')
  @ApiOperation({
    summary:
      'Receive goods against a PO: generates GRN, updates WAC unit_cost, and posts INFLOW stock_movements',
  })
  receiveOrder(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReceivePurchaseOrderDto,
    @Req() req: any,
  ) {
    return this.purchasingService.receiveOrder(
      id,
      dto || {},
      req.actor || 'USER:buyer',
    );
  }

  @Get('grns')
  @ApiOperation({
    summary: 'List recent Goods Received Notes joined with supplier and PO number',
  })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  listGrns(@Query('limit') limit?: string) {
    return this.purchasingService.listGrns(limit ? Number(limit) : 50);
  }

  @Get('reports/inflow')
  @ApiOperation({
    summary:
      'Supplier inflow & procurement cost report (monthly view, topSuppliers, totals)',
  })
  getInflowReport() {
    return this.purchasingService.getInflowReport();
  }
}
