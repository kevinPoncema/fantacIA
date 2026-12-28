import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AiService } from '../../ai/services/ai.service';
import { runMcpTool } from '../services/mcp-tool-execution.helper';
import type {
  McpAuthenticatedUser,
  McpToolRegistrar,
} from './mcp-tool-registrar.interface';

@Injectable()
export class AiCatalogMcpTools implements McpToolRegistrar {
  constructor(private readonly aiService: AiService) {}

  registerTools(server: McpServer, _currentUser: McpAuthenticatedUser): void {
    server.registerTool(
      'get_ai_catalog',
      {
        title: 'Obtener catálogo de IA',
        description:
          'Consulta el catálogo de proveedores, modelos disponibles y estilos de imagen (solo lectura, sin consumo IA ni API keys).',
        annotations: { readOnlyHint: true },
      },
      () => runMcpTool(() => this.aiService.getCatalogWithDynamicOllama()),
    );

    server.registerTool(
      'list_provider_models',
      {
        title: 'Listar modelos de un proveedor',
        description:
          'Lista los modelos registrados para un proveedor IA específico (por ejemplo, openrouter u ollama).',
        inputSchema: {
          provider: z.string().min(1),
          includeInactive: z.boolean().optional(),
          structuredJsonOnly: z.boolean().optional(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.aiService.getModelsForProvider(params.provider, {
            includeInactive: params.includeInactive ?? false,
            structuredJsonOnly: params.structuredJsonOnly ?? false,
          }),
        ),
    );

    server.registerTool(
      'list_openrouter_free_models',
      {
        title: 'Listar modelos gratuitos de OpenRouter',
        description:
          'Consulta los modelos gratuitos de chat disponibles en OpenRouter (solo metadatos, sin consumo IA).',
        inputSchema: {
          refresh: z.boolean().optional(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.aiService.getDynamicFreeOpenRouterModels(params.refresh ?? false),
        ),
    );

    server.registerTool(
      'check_ollama_health',
      {
        title: 'Verificar estado de Ollama',
        description:
          'Comprueba si el servidor local de Ollama está disponible y qué modelos están instalados (solo lectura).',
        annotations: { readOnlyHint: true },
      },
      () => runMcpTool(() => this.aiService.checkOllamaHealth()),
    );

    server.registerTool(
      'list_ollama_installed_models',
      {
        title: 'Listar modelos instalados en Ollama',
        description:
          'Muestra los modelos locales instalados y su estado en memoria en Ollama (solo lectura; sin descargar, descargar de RAM ni borrar).',
        annotations: { readOnlyHint: true },
      },
      () => runMcpTool(() => this.aiService.listInstalledOllamaModels()),
    );
  }
}
