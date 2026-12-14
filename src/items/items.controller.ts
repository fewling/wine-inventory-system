import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/auth.guard';
import {
  CreateWineDto,
  ImportCsvDto,
  ListItemsQueryDto,
  UpdateWineDto,
} from './items.dto';
import { ItemsService } from './items.service';

@ApiTags('Items Master')
@ApiSecurity('api-key')
@Controller('api/items')
export class ItemsController {
  constructor(private readonly itemsService: ItemsService) {}

  @Get()
  @ApiOperation({ summary: 'List wine SKUs with filtering and sorting' })
  listItems(@Query() query: ListItemsQueryDto) {
    return this.itemsService.listItems(query);
  }

  @Get('reports/summary')
  @ApiOperation({
    summary: 'Inventory master summary by category, overall totals, and low-stock items',
  })
  getSummaryReport() {
    return this.itemsService.getSummaryReport();
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get wine details, preferred supplier, and last 20 stock movements',
  })
  getItemById(@Param('id', ParseIntPipe) id: number) {
    return this.itemsService.getItemById(id);
  }

  @Post()
  @Roles('ADMIN', 'BUYER')
  @ApiOperation({
    summary: 'Create a new wine SKU (initial stock recorded via INFLOW ledger movement)',
  })
  createItem(@Body() dto: CreateWineDto, @Req() req: any) {
    return this.itemsService.createItem(dto, req.actor || 'USER:buyer');
  }

  @Patch(':id')
  @Roles('ADMIN', 'BUYER')
  @ApiOperation({
    summary: 'Update mutable wine fields (direct current_stock overwrite is forbidden)',
  })
  updateItem(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateWineDto,
  ) {
    return this.itemsService.updateItem(id, dto);
  }

  @Delete(':id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Soft-delete a wine SKU (is_active = false)' })
  softDeleteItem(@Param('id', ParseIntPipe) id: number) {
    return this.itemsService.softDeleteItem(id);
  }

  @Post('import-csv')
  @Roles('ADMIN', 'BUYER')
  @ApiOperation({
    summary: 'Bulk import/upsert wines from CSV with formula-injection sanitization',
  })
  importCsv(@Body() dto: ImportCsvDto, @Req() req: any) {
    return this.itemsService.importCsv(dto.csv, req.actor || 'USER:buyer');
  }
}
