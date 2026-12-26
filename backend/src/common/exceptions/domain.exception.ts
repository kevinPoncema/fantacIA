export interface DomainErrorDetail {
  field: string;
  reason: string;
}

export interface DomainExceptionOptions {
  code: string;
  httpStatus: number;
  userMessage: string;
  internalMessage?: string;
  retryable?: boolean;
  details?: DomainErrorDetail[];
}

export abstract class DomainException extends Error {
  readonly code: string;
  readonly httpStatus: number;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly details?: DomainErrorDetail[];

  protected constructor(options: DomainExceptionOptions) {
    super(options.internalMessage ?? options.userMessage);
    this.name = new.target.name;
    this.code = options.code;
    this.httpStatus = options.httpStatus;
    this.userMessage = options.userMessage;
    this.retryable = options.retryable ?? false;
    this.details = options.details;

    Object.setPrototypeOf(this, new.target.prototype);
  }
}
