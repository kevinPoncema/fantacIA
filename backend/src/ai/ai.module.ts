import { Module } from '@nestjs/common';
import { AiAdapterFactory } from './adapters/ai-adapter.factory';
import { OllamaAdapter } from './adapters/ollama.adapter';
import { OpenRouterAdapter } from './adapters/openrouter.adapter';
import { AiController } from './controllers/ai.controller';
import { AiService } from './services/ai.service';
import { PromptBuilderService } from './services/prompt-builder.service';

// AiModule permanece stateless: no importa TypeORM ni módulos de dominio.
@Module({
  controllers: [AiController],
  providers: [
    OpenRouterAdapter,
    OllamaAdapter,
    AiAdapterFactory,
    AiService,
    PromptBuilderService,
  ],
  exports: [AiService, PromptBuilderService],
})
export class AiModule {}
