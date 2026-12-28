import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class McpDisabledException extends DomainException {
  constructor() {
    super({
      code: 'mcp_disabled',
      httpStatus: HttpStatus.FORBIDDEN,
      userMessage: 'El servidor MCP está desactivado en este entorno.',
      internalMessage: 'MCP endpoint requested while MCP_ENABLED=false',
      retryable: false,
    });
  }
}

export class McpBasicAuthRequiredException extends DomainException {
  constructor() {
    super({
      code: 'mcp_basic_auth_required',
      httpStatus: HttpStatus.UNAUTHORIZED,
      userMessage: 'Se requiere autenticación HTTP Basic válida para usar MCP.',
      internalMessage: 'Missing or malformed HTTP Basic Authorization header',
      retryable: false,
    });
  }
}

export class McpInvalidOriginException extends DomainException {
  constructor() {
    super({
      code: 'mcp_invalid_origin',
      httpStatus: HttpStatus.FORBIDDEN,
      userMessage: 'El origen de la solicitud MCP no está permitido.',
      internalMessage: 'Request Origin header rejected by MCP allowlist',
      retryable: false,
    });
  }
}
