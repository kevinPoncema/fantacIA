import { Controller, Get, Param, Query } from '@nestjs/common';
import type { AiHealthStatus } from '../adapters/ai-provider.interface';
import {
  AiService,
  type AiCatalogResponseView,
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
