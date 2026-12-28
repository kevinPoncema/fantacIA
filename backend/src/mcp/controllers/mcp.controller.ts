import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { McpBasicAuthRequiredException } from '../exceptions/mcp.exceptions';
import {
  McpBasicAuthGuard,
  type McpAuthenticatedRequest,
} from '../guards/mcp-basic-auth.guard';
import { McpServerService } from '../services/mcp-server.service';

@Public()
@UseGuards(McpBasicAuthGuard)
@Controller('mcp')
export class McpController {
  constructor(private readonly mcpServerService: McpServerService) {}

  @Post()
  async handlePost(
    @Req() request: McpAuthenticatedRequest,
    @Res() response: Response,
  ): Promise<void> {
    if (!request.mcpUser) {
      throw new McpBasicAuthRequiredException();
    }

    await this.mcpServerService.handleHttpRequest(
      request.mcpUser,
      request,
      response,
    );
  }

  @Get()
  @HttpCode(HttpStatus.METHOD_NOT_ALLOWED)
  rejectGet(@Res() response: Response): void {
    response.setHeader('Allow', 'POST');
    response.status(HttpStatus.METHOD_NOT_ALLOWED).json({
      error: {
        code: 'method_not_allowed',
        message: 'El servidor MCP funciona en modo stateless y solo acepta POST.',
        retryable: false,
      },
    });
  }

  @Delete()
  @HttpCode(HttpStatus.METHOD_NOT_ALLOWED)
  rejectDelete(@Res() response: Response): void {
    response.setHeader('Allow', 'POST');
    response.status(HttpStatus.METHOD_NOT_ALLOWED).json({
      error: {
        code: 'method_not_allowed',
        message: 'El servidor MCP funciona en modo stateless y solo acepta POST.',
        retryable: false,
      },
    });
  }
}
