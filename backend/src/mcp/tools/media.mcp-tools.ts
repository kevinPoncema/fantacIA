import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { UPLOAD_PURPOSES } from '../../shared/dto/media.dto';
import { MediaService } from '../../shared/services/media.service';
import {
  buildMcpImageToolResult,
  runMcpTool,
  toMcpErrorResult,
} from '../services/mcp-tool-execution.helper';
import type {
  McpAuthenticatedUser,
  McpToolRegistrar,
} from './mcp-tool-registrar.interface';

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

@Injectable()
export class MediaMcpTools implements McpToolRegistrar {
  constructor(private readonly mediaService: MediaService) {}

  registerTools(server: McpServer, currentUser: McpAuthenticatedUser): void {
    server.registerTool(
      'upload_media_image',
      {
        title: 'Subir imagen a almacenamiento S3',
        description:
          'Sube una imagen (PNG, JPEG o WEBP) codificada en base64 al almacenamiento S3-compatible cuando S3_ENABLED=true (no usa IA).',
        inputSchema: {
          purpose: z.enum(UPLOAD_PURPOSES),
          mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
          base64Content: z.string().min(1),
        },
      },
      (params) =>
        runMcpTool(() => {
          const buffer = this.decodeValidatedImageBase64(params.base64Content);
          return this.mediaService.uploadImage(
            currentUser.userId,
            params.purpose,
            {
              buffer,
              mimetype: params.mimeType,
              size: buffer.length,
            },
          );
        }),
    );

    server.registerTool(
      'get_media_object',
      {
        title: 'Obtener imagen de almacenamiento S3',
        description:
          'Lee una imagen almacenada en S3 mediante su ruta relativa validada y la devuelve en base64 (solo si S3_ENABLED=true y tienes permiso).',
        inputSchema: {
          path: z.string().min(1),
        },
        annotations: { readOnlyHint: true },
      },
      async (params) => {
        try {
          const storedObject = await this.mediaService.getObject(
            currentUser.userId,
            params.path,
          );
          return buildMcpImageToolResult(
            {
              path: params.path,
              contentType: storedObject.contentType,
              sizeBytes: storedObject.bodyBytes.length,
            },
            storedObject.bodyBytes.toString('base64'),
            storedObject.contentType,
          );
        } catch (caughtError: unknown) {
          return toMcpErrorResult(caughtError);
        }
      },
    );
  }

  private decodeValidatedImageBase64(rawBase64: string): Buffer {
    const cleanedBase64 = rawBase64
      .trim()
      .replace(/^data:image\/(?:png|jpeg|webp);base64,/i, '')
      .replace(/\s+/g, '');

    if (
      cleanedBase64.length === 0 ||
      cleanedBase64.length % 4 !== 0 ||
      !BASE64_PATTERN.test(cleanedBase64)
    ) {
      return Buffer.alloc(0);
    }

    return Buffer.from(cleanedBase64, 'base64');
  }
}
