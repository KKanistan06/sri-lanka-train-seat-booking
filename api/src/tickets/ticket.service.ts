import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import { generateQrPng } from './qr-code';

const TICKET_PREFIX = 'SLR1';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class TicketService {
  private readonly signingSecret: string;

  constructor(config: ConfigService) {
    this.signingSecret = config.get<string>('TICKET_SIGNING_SECRET')?.trim()
      || config.get<string>('OTP_PEPPER', 'development-ticket-signing-secret-change-me');
  }

  payload(ticketCode: string): string {
    const normalized = this.normalizeTicketCode(ticketCode);
    return `${TICKET_PREFIX}:${normalized}:${this.signature(normalized)}`;
  }

  qrPng(ticketCode: string): Buffer {
    return generateQrPng(this.payload(ticketCode));
  }

  resolve(scannedValue: string): { ticketCode: string; method: 'signed_qr' | 'ticket_code' } {
    const value = scannedValue.trim().toUpperCase();
    if (UUID_PATTERN.test(value)) {
      return { ticketCode: value.toLowerCase(), method: 'ticket_code' };
    }
    const [prefix, code, suppliedSignature, ...extra] = value.split(':');
    if (prefix !== TICKET_PREFIX || !code || !suppliedSignature || extra.length > 0) {
      throw new BadRequestException('Invalid ticket QR payload');
    }
    const normalized = this.normalizeTicketCode(code);
    const expected = Buffer.from(this.signature(normalized), 'hex');
    let supplied: Buffer;
    try {
      supplied = Buffer.from(suppliedSignature, 'hex');
    } catch {
      throw new BadRequestException('Invalid ticket QR signature');
    }
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      throw new BadRequestException('Ticket QR signature is invalid');
    }
    return { ticketCode: normalized.toLowerCase(), method: 'signed_qr' };
  }

  normalizeTicketCode(ticketCode: string): string {
    const normalized = ticketCode.trim().toUpperCase();
    if (!UUID_PATTERN.test(normalized)) {
      throw new BadRequestException('Ticket code must be a valid UUID');
    }
    return normalized;
  }

  private signature(normalizedTicketCode: string): string {
    return createHmac('sha256', this.signingSecret)
      .update(`${TICKET_PREFIX}:${normalizedTicketCode}`)
      .digest('hex')
      .slice(0, 18)
      .toUpperCase();
  }
}
