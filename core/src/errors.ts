export type DomainErrorCode =
  | 'INVALID_AMOUNT'
  | 'UNKNOWN_HSN'
  | 'GST_RATE_UNKNOWN'
  | 'UNSUPPORTED_RATE'
  | 'FREIGHT_UNKNOWN'
  | 'LINE_NOT_QUOTED'
  | 'SPEC_NOT_CONFIRMED'
  | 'NO_QUOTES'
  | 'INVALID_LEDGER_VALUE';

/** Every domain failure is explicit and carries a stable code the UI can explain. */
export class DomainError extends Error {
  public readonly code: DomainErrorCode;
  public readonly details: Readonly<Record<string, unknown>>;

  constructor(code: DomainErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.details = details;
  }
}
