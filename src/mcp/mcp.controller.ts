import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { JsonRpcResponse, McpService } from './mcp.service';

interface AuthenticatedRequest extends Request {
  userRole?: Role;
}

@ApiTags('MCP Gateway (JSON-RPC 2.0)')
@ApiSecurity('x-api-key')
@ApiHeader({
  name: 'x-user-role',
  description: 'RBAC role (ADMIN, BUYER, ANALYST, AI_AGENT)',
  required: true,
})
@Controller('mcp')
export class McpController {
  constructor(private readonly mcpService: McpService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @Roles(Role.ADMIN, Role.BUYER, Role.ANALYST, Role.AI_AGENT)
  @ApiOperation({
    summary:
      'MCP JSON-RPC 2.0 gateway supporting initialize, tools/list, tools/call, resources/list, and resources/read',
  })
  async handleMcp(
    @Body() body: Record<string, any>,
    @Req() req: AuthenticatedRequest,
  ): Promise<JsonRpcResponse> {
    const rawRole = req.headers['x-user-role'];
    const headerRole =
      typeof rawRole === 'string'
        ? (rawRole.trim().toUpperCase() as Role)
        : undefined;
    const userRole = req.userRole ?? headerRole ?? Role.ANALYST;

    return this.mcpService.handleJsonRpc(body, userRole);
  }
}
