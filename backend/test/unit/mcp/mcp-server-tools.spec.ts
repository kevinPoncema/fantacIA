import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { McpServerService } from '../../../src/mcp/services/mcp-server.service';
import { runMcpTool } from '../../../src/mcp/services/mcp-tool-execution.helper';
import { AiCatalogMcpTools } from '../../../src/mcp/tools/ai-catalog.mcp-tools';
import { BackupMcpTools } from '../../../src/mcp/tools/backup.mcp-tools';
import { CharacterMcpTools } from '../../../src/mcp/tools/character.mcp-tools';
import { ChatMcpTools } from '../../../src/mcp/tools/chat.mcp-tools';
import { LorebookMcpTools } from '../../../src/mcp/tools/lorebook.mcp-tools';
import { MediaMcpTools } from '../../../src/mcp/tools/media.mcp-tools';
import { PersonaMcpTools } from '../../../src/mcp/tools/persona.mcp-tools';
import { ProfileMcpTools } from '../../../src/mcp/tools/profile.mcp-tools';
import { RoleplayMcpTools } from '../../../src/mcp/tools/roleplay.mcp-tools';
import { TagMcpTools } from '../../../src/mcp/tools/tag.mcp-tools';
import { CharacterPrivateException } from '../../../src/shared/exceptions/character.exceptions';
import type { AiService } from '../../../src/ai/services/ai.service';
import type { CharacterChatTurnService } from '../../../src/character-chat/services/character-chat-turn.service';
import type { GameStateService } from '../../../src/roleplay/services/game-state.service';
import type { RoleplayTurnService } from '../../../src/roleplay/services/roleplay-turn.service';
import type { AuthService } from '../../../src/shared/services/auth.service';
import type { BackupService } from '../../../src/shared/services/backup.service';
import type { CharacterService } from '../../../src/shared/services/character.service';
import type { ChatBaseService } from '../../../src/shared/services/chat-base.service';
import type { LorebookService } from '../../../src/shared/services/lorebook.service';
import type { MediaService } from '../../../src/shared/services/media.service';
import type { PersonaService } from '../../../src/shared/services/persona.service';
import type { TagService } from '../../../src/shared/services/tag.service';

function extractRegisteredToolNames(server: McpServer): string[] {
  const internalServer = server as unknown as {
    _registeredTools: Record<string, unknown>;
  };
  return Object.keys(internalServer._registeredTools).sort();
}

describe('McpServerService & runMcpTool', () => {
  it('registers character management and roleplay decision tools while excluding forbidden ones', () => {
    const serverService = new McpServerService([
      new ProfileMcpTools({} as AuthService),
      new AiCatalogMcpTools({} as AiService),
      new PersonaMcpTools({} as PersonaService),
      new TagMcpTools({} as TagService),
      new CharacterMcpTools({} as CharacterService),
      new LorebookMcpTools({} as LorebookService),
      new ChatMcpTools(
        {} as ChatBaseService,
        {} as CharacterChatTurnService,
        {} as RoleplayTurnService,
      ),
      new RoleplayMcpTools(
        {} as GameStateService,
        {} as RoleplayTurnService,
      ),
      new BackupMcpTools({} as BackupService),
      new MediaMcpTools({} as MediaService),
    ]);

    const server = serverService.createConfiguredServer({
      userId: 'user-1',
      username: 'kevin_rp',
    });
    const toolNames = extractRegisteredToolNames(server);

    expect(toolNames).toEqual(
      expect.arrayContaining([
        'get_my_profile',
        'update_my_profile',
        'get_ai_catalog',
        'list_provider_models',
        'list_openrouter_free_models',
        'check_ollama_health',
        'list_ollama_installed_models',
        'list_personas',
        'create_persona',
        'list_tags',
        'create_tag',
        'list_characters',
        'get_character',
        'create_character',
        'update_character',
        'archive_character',
        'restore_character',
        'list_lorebook_entries',
        'create_lorebook_entry',
        'list_chats',
        'get_chat',
        'update_chat',
        'create_standard_chat',
        'continue_standard_chat',
        'create_roleplay_chat',
        'continue_roleplay_chat',
        'list_chat_messages',
        'list_chat_summaries',
        'get_chat_usage',
        'list_chat_characters',
        'add_chat_character',
        'update_chat_character',
        'remove_chat_character',
        'get_game_state',
        'update_game_state',
        'roll_dice',
        'export_character',
        'export_chat',
        'export_full_backup',
        'import_backup',
        'upload_media_image',
        'get_media_object',
      ]),
    );

    const forbiddenPatterns = [
      /delete_chat/,
      /send_message/,
      /stream/,
      /retry/,
      /regenerate/,
      /last_user/,
      /compact/,
      /digest/,
      /generate_.*image/,
      /pull_ollama/,
      /unload_ollama/,
      /delete_ollama/,
      /credential/,
      /api_key/,
      /settings/,
      /mcp_key/,
      /session/,
    ];

    for (const toolName of toolNames) {
      for (const pattern of forbiddenPatterns) {
        expect(toolName).not.toMatch(pattern);
      }
    }
  });

  it('maps DomainException to isError CallToolResult with Spanish message and sanitizes unknown errors', async () => {
    const domainErrorResult = await runMcpTool(() => {
      throw new CharacterPrivateException();
    });
    expect(domainErrorResult.isError).toBe(true);
    const parsedDomainError = JSON.parse(
      (domainErrorResult.content[0] as { type: 'text'; text: string }).text,
    ) as { code: string; message: string; retryable: boolean };
    expect(parsedDomainError.code).toBe('character_private');
    expect(parsedDomainError.retryable).toBe(false);
    expect(parsedDomainError.message).toMatch(/privado/i);

    const unexpectedErrorResult = await runMcpTool(() => {
      throw new Error('secret-api-key-should-never-leak');
    });
    expect(unexpectedErrorResult.isError).toBe(true);
    const rawText = (
      unexpectedErrorResult.content[0] as { type: 'text'; text: string }
    ).text;
    expect(rawText).not.toContain('secret-api-key-should-never-leak');
    expect(JSON.parse(rawText)).toEqual({
      code: 'internal_server_error',
      message: 'Ocurrió un error interno al ejecutar la herramienta MCP.',
      retryable: false,
    });
  });
});
