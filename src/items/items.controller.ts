import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import {
  CreateItemDto,
  ImportCsvDto,
  ImportCsvResultDto,
  InventorySummaryReportDto,
  QueryItemsDto,
  UpdateItemDto,
  WineItemDto,
  WineProfileDto,
} from './dto/item.dto';
import { ItemsService } from './items.service';

@ApiTags('Items & Inventory')
@ApiSecurity('x-api-key')
@ApiSecurity('x-user-role')
@Controller('api/v1')
export class ItemsController {
  constructor(private readonly itemsService: ItemsService) {}

  @Get('items')
  @Roles(Role.ADMIN, Role.BUYER, Role.CASHIER, Role.ANALYST, Role.AI_AGENT)
  @ApiOperation({ summary: 'List wine items with filtering and sorting' })
  async findAll(@Query() query: QueryItemsDto) {
    return this.itemsService.findAll({
      category: query.category,
      search: query.search,
      lowStockOnly:
        query.lowStockOnly !== undefined
          ? query.lowStockOnly === 'true'
          : undefined,
      activeOnly:
        query.activeOnly !== undefined ? query.activeOnly === 'true' : true,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      limit: query.limit,
      offset: query.offset,
    });
  }

  @Get('items/:sku')
  @Roles(Role.ADMIN, Role.BUYER, Role.CASHIER, Role.ANALYST, Role.AI_AGENT)
  @ApiOperation({ summary: 'Get single wine item profile with recent stock ledger' })
  async findOne(@Param('sku') sku: string): Promise<WineProfileDto> {
    return this.itemsService.findOne(sku);
  }

  @Post('items')
  @Roles(Role.ADMIN, Role.BUYER)
  @ApiOperation({ summary: 'Create a new wine item' })
  async create(@Body() dto: CreateItemDto): Promise<WineItemDto> {
    return this.itemsService.create(dto);
  }

  @Patch('items/:sku')
  @Roles(Role.ADMIN, Role.BUYER)
  @ApiOperation({ summary: 'Update wine item metadata or prices' })
  async update(
    @Param('sku') sku: string,
    @Body() dto: UpdateItemDto,
  ): Promise<WineItemDto> {
    return this.itemsService.update(sku, dto);
  }

  @Post('items/import-csv')
  @HttpCode(200)
  @Roles(Role.ADMIN, Role.BUYER)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  @ApiConsumes('application/json', 'multipart/form-data')
  @ApiOperation({
    summary: 'Batch import wines from CSV (JSON csvContent or multipart file)',
  })
  @ApiBody({ type: ImportCsvDto })
  async importCsv(
    @Body() dto: ImportCsvDto,
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<ImportCsvResultDto> {
    const csvContent = file?.buffer
      ? file.buffer.toString('utf8')
      : dto?.csvContent;

    if (!csvContent || csvContent.trim().length === 0) {
      throw new BadRequestException(
        'Either csvContent (JSON) or file (multipart/form-data) must be provided',
      );
    }

    return this.itemsService.importCsv(csvContent);
  }

  @Get('reports/inventory-summary')
  @Roles(Role.ADMIN, Role.BUYER, Role.CASHIER, Role.ANALYST, Role.AI_AGENT)
  @ApiOperation({ summary: 'Get Inventory Master Summary report' })
  async getInventorySummary(): Promise<InventorySummaryReportDto> {
    return this.itemsService.getInventorySummary();
  }
}
