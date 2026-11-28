export type AppErrorCode =
  | 'NOT_CONFIGURED'
  | 'VALIDATION'
  | 'LLM_INVALID_OUTPUT'
  | 'EXTERNAL_API'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'CONFLICT'
  | 'INVALID_TRANSITION'
  | 'OTP_INVALID'
  | 'LIMIT_EXCEEDED';

const HTTP_STATUS: Record<AppErrorCode, number> = {
  NOT_CONFIGURED: 503,
  VALIDATION: 400,
  LLM_INVALID_OUTPUT: 502,
  EXTERNAL_API: 502,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  CONFLICT: 409,
  INVALID_TRANSITION: 409,
  OTP_INVALID: 401,
  LIMIT_EXCEEDED: 429,
};

/**
 * Every failure the user can see. `action` tells them what to do next.
 * NOT_CONFIGURED means an integration needs credentials or approval; it never fakes success.
 */
export class AppError extends Error {
  public readonly code: AppErrorCode;
  public readonly action: string;
  public readonly details: Readonly<Record<string, unknown>>;

  constructor(code: AppErrorCode, message: string, action: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.action = action;
    this.details = details;
  }

  get httpStatus(): number {
    return HTTP_STATUS[this.code];
  }
}

export function notConfigured(integration: string, setting: string): AppError {
  return new AppError('NOT_CONFIGURED', `${integration} is not configured`, `Set ${setting} (see docs/OPERATIONS.md, "Integrations")`, { integration, setting });
}
