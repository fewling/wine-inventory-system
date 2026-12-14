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
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import type { RequestWithContext } from '../common/guards/api-key-rbac.guard';
import {
  CreateSalesInvoiceDto,
  DailySalesQueryDto,
  DailySalesReportDto,
  QuerySalesInvoicesDto,
  SalesInvoiceDto,
  UpdateInvoiceStatusDto,
  UpdateInvoiceStatusResultDto,
} from './dto/sales.dto';
import { SalesService } from './sales.service';

@ApiTags('Sales & Daily Outflow')
@ApiSecurity('x-api-key')
@ApiSecurity('x-user-role')
@Controller('api/v1')
export class SalesController {
  constructor(private readonly salesService: SalesService) {}

  @Get('sales/invoices')
  @Roles(Role.ADMIN, Role.CASHIER, Role.ANALYST, Role.AI_AGENT)
  @ApiOperation({ summary: 'List sales invoices' })
  async listInvoices(@Query() query: QuerySalesInvoicesDto) {
    return this.salesService.listInvoices(query);
  }

  @Get('sales/invoices/:id')
  @Roles(Role.ADMIN, Role.CASHIER, Role.ANALYST, Role.AI_AGENT)
  @ApiOperation({ summary: 'Get sales invoice by ID with line items' })
  async getInvoice(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<SalesInvoiceDto> {
    return this.salesService.getInvoice(id);
  }

  @Post('sales/invoices')
  @Roles(Role.ADMIN, Role.CASHIER)
  @ApiOperation({
    summary:
      'Create sales invoice with atomic stock deduction and oversell guard',
  })
  async createInvoice(
    @Body() dto: CreateSalesInvoiceDto,
    @Req() req: RequestWithContext,
  ): Promise<SalesInvoiceDto> {
    return this.salesService.createInvoice(dto, req.userRole || 'USER');
  }

  @Patch('sales/invoices/:id/status')
  @Roles(Role.ADMIN, Role.CASHIER)
  @ApiOperation({
    summary:
      'Update invoice payment status (supports idempotent REFUNDED stock restoration)',
  })
  async updateInvoiceStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateInvoiceStatusDto,
  ): Promise<UpdateInvoiceStatusResultDto> {
    return this.salesService.updateInvoiceStatus(id, dto.paymentStatus);
  }

  @Get('reports/daily-sales')
  @Roles(Role.ADMIN, Role.CASHIER, Role.ANALYST, Role.AI_AGENT)
  @ApiOperation({ summary: 'Get Daily Sales Outflow report' })
  async getDailySalesReport(
    @Query() query: DailySalesQueryDto,
  ): Promise<DailySalesReportDto> {
    return this.salesService.getDailySalesReport(query.days ?? 30);
  }
}
