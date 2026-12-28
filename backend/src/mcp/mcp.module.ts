import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { CharacterChatModule } from '../character-chat/character-chat.module';
import { RoleplayModule } from '../roleplay/roleplay.module';
import { SharedModule } from '../shared/shared.module';
import { McpController } from './controllers/mcp.controller';
import { McpBasicAuthGuard } from './guards/mcp-basic-auth.guard';
import { McpServerService } from './services/mcp-server.service';
import { AiCatalogMcpTools } from './tools/ai-catalog.mcp-tools';
import { BackupMcpTools } from './tools/backup.mcp-tools';
import { CharacterMcpTools } from './tools/character.mcp-tools';
import { ChatMcpTools } from './tools/chat.mcp-tools';
import { LorebookMcpTools } from './tools/lorebook.mcp-tools';
import {
  MCP_TOOL_REGISTRARS,
  type McpToolRegistrar,
} from './tools/mcp-tool-registrar.interface';
import { MediaMcpTools } from './tools/media.mcp-tools';
import { PersonaMcpTools } from './tools/persona.mcp-tools';
import { ProfileMcpTools } from './tools/profile.mcp-tools';
import { RoleplayMcpTools } from './tools/roleplay.mcp-tools';
import { TagMcpTools } from './tools/tag.mcp-tools';

const TOOL_REGISTRAR_PROVIDERS = [
  ProfileMcpTools,
  AiCatalogMcpTools,
  PersonaMcpTools,
  TagMcpTools,
  CharacterMcpTools,
  LorebookMcpTools,
  ChatMcpTools,
  RoleplayMcpTools,
  BackupMcpTools,
  MediaMcpTools,
];

@Module({
  imports: [SharedModule, AiModule, CharacterChatModule, RoleplayModule],
  controllers: [McpController],
  providers: [
    McpBasicAuthGuard,
    ...TOOL_REGISTRAR_PROVIDERS,
    {
      provide: MCP_TOOL_REGISTRARS,
      inject: TOOL_REGISTRAR_PROVIDERS,
      useFactory: (
        ...registrars: McpToolRegistrar[]
      ): readonly McpToolRegistrar[] => registrars,
    },
    McpServerService,
  ],
})
export class McpModule {}
