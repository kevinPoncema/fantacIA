import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { DomainException } from '../../common/exceptions/domain.exception';
import type { AiHealthStatus } from '../adapters/ai-provider.interface';
import type { OllamaInstalledModelsView } from '../adapters/ollama.adapter';
import { OllamaModelNameDto } from '../dto/ollama-model.dto';
import {
  AiService,
  type AiCatalogResponseView,
  type DynamicOpenRouterFreeModelsView,
  type ProviderModelsResponseView,
} from '../services/ai.service';

@Controller('ai')
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Get('catalog')
  getCatalog(): Promise<AiCatalogResponseView> {
    return this.aiService.getCatalogWithDynamicOllama();
  }

  @Get('providers/ollama/health')
  checkOllamaHealth(): Promise<AiHealthStatus> {
    return this.aiService.checkOllamaHealth();
  }

  @Get('providers/ollama/models/installed')
  listInstalledOllamaModels(): Promise<OllamaInstalledModelsView> {
    return this.aiService.listInstalledOllamaModels();
  }

  @Post('providers/ollama/models/pull/stream')
  async pullOllamaModelStream(
    @Body() dto: OllamaModelNameDto,
    @Res() response: Response,
  ): Promise<void> {
    response.status(HttpStatus.OK);
    response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('Connection', 'keep-alive');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();

    const abortController = new AbortController();
    let isClosed = false;
    const handleClose = (): void => {
      isClosed = true;
      if (!response.writableEnded) {
        abortController.abort();
      }
    };
    response.on('close', handleClose);

    const writeEvent = (eventName: string, payload: unknown): void => {
      if (isClosed || response.writableEnded || response.destroyed) return;
      response.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      for await (const chunk of this.aiService.pullOllamaModelStream(
        dto.modelName,
        abortController.signal,
      )) {
        writeEvent(chunk.isDone ? 'done' : 'progress', chunk);
      }
    } catch (caughtError: unknown) {
      if (!abortController.signal.aborted) {
        writeEvent('error', {
          code:
            caughtError instanceof DomainException
              ? caughtError.code
              : 'provider_error',
          message:
            caughtError instanceof DomainException
              ? caughtError.userMessage
              : 'No se pudo descargar el modelo de Ollama.',
          retryable:
            caughtError instanceof DomainException
              ? caughtError.retryable
              : true,
        });
      }
    } finally {
      isClosed = true;
      response.off('close', handleClose);
      if (!response.writableEnded && !response.destroyed) {
        response.end();
      }
    }
  }

  @Post('providers/ollama/models/unload')
  @HttpCode(HttpStatus.NO_CONTENT)
  unloadOllamaModel(@Body() dto: OllamaModelNameDto): Promise<void> {
    return this.aiService.unloadOllamaModel(dto.modelName);
  }

  @Delete('providers/ollama/models/:modelName')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteOllamaModel(@Param('modelName') modelName: string): Promise<void> {
    return this.aiService.deleteOllamaModel(modelName);
  }

  @Get('providers/openrouter/models/free')
  getOpenRouterFreeModels(
    @Query('refresh') refresh?: string,
  ): Promise<DynamicOpenRouterFreeModelsView> {
    return this.aiService.getDynamicFreeOpenRouterModels(refresh === 'true');
  }

  @Get('providers/:provider/models')
  getProviderModels(
    @Param('provider') provider: string,
    @Query('includeInactive') includeInactive?: string,
    @Query('structuredJsonOnly') structuredJsonOnly?: string,
  ): ProviderModelsResponseView {
    return this.aiService.getModelsForProvider(provider, {
      includeInactive: includeInactive === 'true',
      structuredJsonOnly: structuredJsonOnly === 'true',
    });
  }
}
