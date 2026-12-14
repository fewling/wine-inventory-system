import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { join } from 'path';
import { Public } from './common/decorators/public.decorator';
import { DatabaseService } from './database/database.service';
import { ErpNextClientService } from './erp-client/erpnext-client.service';

@ApiTags('Health & UI')
@Controller()
export class HealthController {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly erpClient: ErpNextClientService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Serve Wine Inventory Dashboard' })
  serveDashboard(@Res() res: Response): void {
    res.sendFile(join(process.cwd(), 'public', 'index.html'));
  }

  @Public()
  @Get('health')
  @ApiOperation({ summary: 'Health check endpoint' })
  @ApiResponse({ status: 200, description: 'Service and PostgreSQL are healthy' })
  @ApiResponse({ status: 503, description: 'Database unreachable' })
  async getHealth(@Res() res: Response): Promise<void> {
    const dbOk = await this.databaseService.healthCheck();
    const payload = {
      status: dbOk ? 'ok' : 'error',
      mode: this.erpClient.getMode(),
      database: dbOk ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
    };

    res.status(dbOk ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE).json(payload);
  }
}
