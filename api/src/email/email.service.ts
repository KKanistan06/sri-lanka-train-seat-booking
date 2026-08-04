import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { SendMailOptions, Transporter } from 'nodemailer';
import { TicketService } from '../tickets/ticket.service';

export type EmailDeliveryMode = 'capture' | 'smtp';

export interface EmailAcceptance {
  status: 'accepted';
  mode: EmailDeliveryMode;
  providerMessageId: string | null;
}

export interface TicketEmailSeat {
  bookingId: string;
  ticketCode: string;
  coachNumber: string;
  seatNumber: string;
}

export interface BookingEmailJourney {
  trainName: string;
  date: string;
  from: string;
  to: string;
  travelClass: string;
  seats: TicketEmailSeat[];
}

export interface BookingEmailPayload {
  reservationId: string;
  passengerCount: number;
  totalFare: string;
  journeys: BookingEmailJourney[];
}

export interface TripCancellationEmailPayload {
  tripId: string;
  reservationId: string | null;
  trainName: string;
  date: string;
  departureAt: string;
  from: string;
  to: string;
  seats: TicketEmailSeat[];
}

@Injectable()
export class EmailService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EmailService.name);
  private readonly transporter: Transporter;
  private readonly enabled: boolean;
  private readonly mode: EmailDeliveryMode;
  private readonly verifyOnStartup: boolean;
  private readonly from: string;

  constructor(
    private readonly config: ConfigService,
    private readonly tickets: TicketService,
  ) {
    this.enabled = config.get<string>('EMAIL_DELIVERY_ENABLED', 'false') === 'true';
    this.mode = config.get<EmailDeliveryMode>('EMAIL_DELIVERY_MODE', 'capture');
    this.verifyOnStartup = config.get<string>('SMTP_VERIFY_ON_STARTUP', 'true') === 'true';
    this.from = config.get<string>('SMTP_FROM', 'Sri Lanka Rail Booking <no-reply@railway.local>');
    const user = config.get<string>('SMTP_USER')?.trim();
    const pass = config.get<string>('SMTP_PASSWORD');
    this.transporter = nodemailer.createTransport({
      host: config.get<string>('SMTP_HOST', 'mailpit'),
      port: Number(config.get<string>('SMTP_PORT', '1025')),
      secure: config.get<string>('SMTP_SECURE', 'false') === 'true',
      requireTLS:
        config.get<string>(
          'SMTP_REQUIRE_TLS',
          config.get<string>('NODE_ENV') === 'production' ? 'true' : 'false',
        ) === 'true',
      auth: user && pass ? { user, pass } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }

  async onModuleInit(): Promise<void> {
    if (!this.enabled || !this.verifyOnStartup) return;
    try {
      await this.transporter.verify();
      this.logger.log(`SMTP transport verified (${this.mode} mode)`);
    } catch {
      this.logger.error('SMTP transport verification failed');
      throw new Error('SMTP is enabled but the configured server is unreachable or rejected authentication');
    }
  }

  onModuleDestroy(): void {
    this.transporter.close();
  }

  async sendVerificationOtp(recipient: string, otp: string): Promise<EmailAcceptance> {
    return this.deliver(recipient, {
      from: this.from,
      to: recipient,
      subject: 'Verify your train booking account',
      text: [
        'Use the following one-time code to verify your email address:',
        '',
        otp,
        '',
        'This code expires in 10 minutes. Do not share it with anyone.',
      ].join('\n'),
    });
  }

  async sendBookingConfirmation(
    recipient: string,
    payload: BookingEmailPayload,
  ): Promise<EmailAcceptance> {
    const allSeats = payload.journeys.flatMap((journey) => journey.seats);
    const attachments = this.ticketAttachments(allSeats);
    const journeyLines = payload.journeys.flatMap((journey, index) => [
      '',
      `${index === 0 ? 'Outbound' : 'Return'} journey`,
      `Train: ${journey.trainName}`,
      `Date: ${journey.date}`,
      `From: ${journey.from}`,
      `To: ${journey.to}`,
      `Class: ${journey.travelClass}`,
      ...journey.seats.flatMap((seat) => [
        `Seat: ${seat.coachNumber}-${seat.seatNumber}`,
        `Ticket code: ${seat.ticketCode}`,
        `QR payload: ${this.tickets.payload(seat.ticketCode)}`,
      ]),
    ]);

    const journeyHtml = payload.journeys
      .map(
        (journey, index) => `
          <section style="margin-top:24px;padding-top:16px;border-top:1px solid #e2e8f0">
            <h2 style="font-size:16px;margin:0 0 8px">${index === 0 ? 'Outbound' : 'Return'} journey</h2>
            <p style="margin:4px 0"><strong>Train:</strong> ${this.escapeHtml(journey.trainName)}</p>
            <p style="margin:4px 0"><strong>Date:</strong> ${this.escapeHtml(journey.date)}</p>
            <p style="margin:4px 0"><strong>Route:</strong> ${this.escapeHtml(journey.from)} to ${this.escapeHtml(journey.to)}</p>
            <p style="margin:4px 0"><strong>Class:</strong> ${this.escapeHtml(journey.travelClass)}</p>
            ${journey.seats.map((seat) => this.ticketHtml(seat)).join('')}
          </section>`,
      )
      .join('');

    return this.deliver(recipient, {
      from: this.from,
      to: recipient,
      subject: `Booking confirmed - ${payload.reservationId}`,
      text: [
        'Your train seat reservation is confirmed.',
        '',
        `Reservation: ${payload.reservationId}`,
        `Passengers: ${payload.passengerCount}`,
        `Total: LKR ${payload.totalFare}`,
        ...journeyLines,
        '',
        'Keep each QR ticket and ticket code. Railway staff can use it to identify the individual seat booking during travel or a refund review.',
      ].join('\n'),
      html: `
        <main style="font-family:Arial,sans-serif;color:#0f172a;line-height:1.5;max-width:680px">
          <h1 style="font-size:20px">Your train seat reservation is confirmed</h1>
          <p><strong>Reservation:</strong> ${this.escapeHtml(payload.reservationId)}</p>
          <p><strong>Passengers:</strong> ${payload.passengerCount}</p>
          <p><strong>Total:</strong> LKR ${this.escapeHtml(payload.totalFare)}</p>
          ${journeyHtml}
          <p style="margin-top:24px;font-size:13px;color:#475569">
            Keep each QR ticket and ticket code. They uniquely identify the individual reserved seat for journey validation and refund review.
          </p>
        </main>`,
      attachments,
    });
  }

  async sendTripCancellation(
    recipient: string,
    payload: TripCancellationEmailPayload,
  ): Promise<EmailAcceptance> {
    const attachments = this.ticketAttachments(payload.seats);
    const reservationLine = payload.reservationId
      ? `Reservation: ${payload.reservationId}`
      : 'Reservation: legacy individual seat booking';

    return this.deliver(recipient, {
      from: this.from,
      to: recipient,
      subject: `Scheduled train cancelled - ${payload.trainName} on ${payload.date}`,
      text: [
        'The following scheduled train has been cancelled by the railway administrator.',
        '',
        reservationLine,
        `Train: ${payload.trainName}`,
        `Date: ${payload.date}`,
        `Departure: ${payload.departureAt}`,
        `From: ${payload.from}`,
        `To: ${payload.to}`,
        ...payload.seats.flatMap((seat) => [
          `Cancelled seat: ${seat.coachNumber}-${seat.seatNumber}`,
          `Ticket code: ${seat.ticketCode}`,
        ]),
        '',
        'Only this scheduled train and its seat tickets were cancelled. Any separately scheduled return journey remains active.',
        'The cancelled ticket codes are retained as refund references. Automatic payment refunds are not implemented in this assessment build; present the ticket QR/code for refund processing or review.',
      ].join('\n'),
      html: `
        <main style="font-family:Arial,sans-serif;color:#0f172a;line-height:1.5;max-width:680px">
          <h1 style="font-size:20px;color:#b91c1c">Scheduled train cancelled</h1>
          <p>The following scheduled train has been cancelled by the railway administrator.</p>
          <p><strong>${this.escapeHtml(reservationLine)}</strong></p>
          <p><strong>Train:</strong> ${this.escapeHtml(payload.trainName)}</p>
          <p><strong>Date:</strong> ${this.escapeHtml(payload.date)}</p>
          <p><strong>Departure:</strong> ${this.escapeHtml(payload.departureAt)}</p>
          <p><strong>Route:</strong> ${this.escapeHtml(payload.from)} to ${this.escapeHtml(payload.to)}</p>
          ${payload.seats.map((seat) => this.ticketHtml(seat, 'Cancelled seat')).join('')}
          <p style="margin-top:20px"><strong>Important:</strong> Only this scheduled train was cancelled. A separately scheduled return journey remains active.</p>
          <p>The ticket QR codes remain the unique refund references. Automatic payment refunds are not implemented in this assessment build.</p>
        </main>`,
      attachments,
    });
  }

  private ticketAttachments(seats: TicketEmailSeat[]) {
    return seats.map((seat) => ({
      filename: `ticket-${seat.coachNumber}-${seat.seatNumber}-${seat.ticketCode}.png`,
      content: this.tickets.qrPng(seat.ticketCode),
      contentType: 'image/png',
      cid: this.ticketCid(seat.ticketCode),
    }));
  }

  private ticketHtml(seat: TicketEmailSeat, label = 'Seat'): string {
    return `
      <div style="margin-top:16px;padding:14px;border:1px solid #cbd5e1;border-radius:6px">
        <p style="margin:0 0 8px"><strong>${label}:</strong> ${this.escapeHtml(seat.coachNumber)}-${this.escapeHtml(seat.seatNumber)}</p>
        <img src="cid:${this.ticketCid(seat.ticketCode)}" width="220" height="220" alt="QR ticket ${this.escapeHtml(seat.ticketCode)}" style="display:block;max-width:220px" />
        <p style="margin:8px 0 0;font-family:monospace;font-size:12px;word-break:break-all">${this.escapeHtml(seat.ticketCode)}</p>
      </div>`;
  }

  private ticketCid(ticketCode: string): string {
    return `ticket-${ticketCode.toLowerCase()}@rail-booking`;
  }

  private escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  private async deliver(
    recipient: string,
    message: SendMailOptions,
  ): Promise<EmailAcceptance> {
    this.assertEnabled();
    let result: any;
    try {
      result = await this.transporter.sendMail(message);
    } catch {
      throw new ServiceUnavailableException(
        'The email service could not accept the message. Please try again later.',
      );
    }

    const expectedRecipient = recipient.trim().toLowerCase();
    const accepted = this.envelopeAddresses(result?.accepted);
    const rejected = this.envelopeAddresses(result?.rejected);
    if (!accepted.includes(expectedRecipient) || rejected.includes(expectedRecipient)) {
      throw new ServiceUnavailableException(
        'The email provider did not accept the message. Please check the address and try again.',
      );
    }

    return {
      status: 'accepted',
      mode: this.mode,
      providerMessageId:
        typeof result?.messageId === 'string' && result.messageId.length <= 500
          ? result.messageId
          : null,
    };
  }

  private envelopeAddresses(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value
      .map((address) => {
        if (typeof address === 'string') return address;
        if (address && typeof address === 'object' && 'address' in address) {
          return String((address as { address: unknown }).address);
        }
        return '';
      })
      .map((address) => address.trim().toLowerCase())
      .filter(Boolean);
  }

  private assertEnabled(): void {
    if (!this.enabled) {
      throw new ServiceUnavailableException('Email delivery is not configured');
    }
  }
}
