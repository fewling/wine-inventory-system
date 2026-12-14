import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/auth.guard';
import {
  CreateCustomerDto,
  CreateSalesOrderDto,
  UpdatePaymentStatusDto,
} from './sales.dto';
import { SalesService } from './sales.service';

@ApiTags('Sales')
@ApiSecurity('api-key')
@Controller('api/sales')
export class SalesController {
  constructor(private readonly salesService: SalesService) {}

  @Get('customers')
  @ApiOperation({ summary: 'List all customers' })
  listCustomers() {
    return this.salesService.listCustomers();
  }

  @Post('customers')
  @Roles('ADMIN', 'CASHIER')
  @ApiOperation({ summary: 'Create a new customer' })
  createCustomer(@Body() dto: CreateCustomerDto) {
    return this.salesService.createCustomer(dto);
  }

  @Get('orders')
  @ApiOperation({ summary: 'List recent sales orders with customer and items' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  listOrders(@Query('limit') limit?: string) {
    return this.salesService.listOrders(limit ? Number(limit) : 50);
  }

  @Get('orders/:id/receipt')
  @ApiOperation({ summary: 'Get structured Sales Receipt for an order' })
  getReceipt(@Param('id', ParseIntPipe) id: number) {
    return this.salesService.getReceipt(id);
  }

  @Post('orders')
  @Roles('ADMIN', 'CASHIER')
  @ApiOperation({
    summary: 'Record a sales order, atomically deduct stock, and issue receipt',
  })
  createOrder(@Body() dto: CreateSalesOrderDto, @Req() req: any) {
    const actor = req?.actor || 'USER:cashier';
    return this.salesService.createOrder(dto, actor);
  }

  @Patch('orders/:id/payment')
  @Roles('ADMIN', 'CASHIER')
  @ApiOperation({
    summary:
      'Update payment status; transitioning to REFUNDED atomically restores stock',
  })
  updatePaymentStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePaymentStatusDto,
    @Req() req: any,
  ) {
    const actor = req?.actor || 'USER:cashier';
    return this.salesService.updatePaymentStatus(id, dto, actor);
  }

  @Get('reports/daily-outflow')
  @ApiOperation({
    summary:
      'Daily sales outflow report by category, contribution, top wines, and totals',
  })
  @ApiQuery({ name: 'days', required: false, type: Number })
  getDailyOutflowReport(@Query('days') days?: string) {
    return this.salesService.getDailyOutflowReport(days ? Number(days) : 30);
  }
}
