/** Gateway error in the same shape as the backend API: what went wrong and what to do next. */
export class GatewayError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: 'NOT_LINKED' | 'NOT_ON_WHATSAPP' | 'VALIDATION' | 'FORBIDDEN' | 'LIMIT_EXCEEDED' | 'WHATSAPP_ERROR' | 'NOT_FOUND',
    message: string,
    public readonly action: string,
  ) {
    super(message);
    this.name = 'GatewayError';
  }

  toJSON(): { error: { code: string; message: string; action: string } } {
    return { error: { code: this.code, message: this.message, action: this.action } };
  }
}

export const notLinked = (): GatewayError =>
  new GatewayError(409, 'NOT_LINKED', 'Your WhatsApp is not linked', 'Open WhatsApp settings in FindMyDeal and link your number');
