import { ConfigService } from '@nestjs/config';
import { TicketService } from '../src/tickets/ticket.service';

const ticketCode = '7f1ebde0-fc41-4dbe-956a-a3406f6ea17d';

function createService() {
  return new TicketService(
    new ConfigService({ TICKET_SIGNING_SECRET: 'ticket-test-secret-that-is-at-least-32-characters' }),
  );
}

describe('TicketService signed QR tickets', () => {
  it('creates a deterministic signed payload and resolves it to the seat ticket code', () => {
    const service = createService();
    const payload = service.payload(ticketCode);

    expect(payload).toMatch(/^SLR1:[0-9A-F-]{36}:[0-9A-F]{18}$/);
    expect(service.resolve(payload)).toEqual({ ticketCode, method: 'signed_qr' });
  });

  it('rejects a modified QR signature', () => {
    const service = createService();
    const payload = service.payload(ticketCode);
    const tampered = `${payload.slice(0, -1)}${payload.endsWith('0') ? '1' : '0'}`;

    expect(() => service.resolve(tampered)).toThrow('Ticket QR signature is invalid');
  });

  it('renders a PNG and also accepts the human-readable UUID for manual lookup', () => {
    const service = createService();
    const png = service.qrPng(ticketCode);

    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(service.resolve(ticketCode)).toEqual({ ticketCode, method: 'ticket_code' });
  });
});
