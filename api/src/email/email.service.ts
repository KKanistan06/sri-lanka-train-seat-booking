import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { SendMailOptions, Transporter } from 'nodemailer';

export type EmailDeliveryMode = 'capture' | 'smtp';

export interface EmailAcceptance {
  status: 'accepted';
  mode: EmailDeliveryMode;
  providerMessageId: string | null;
}

export interface BookingEmailJourney {
  trainName: string;
  date: string;
  from: string;
  to: string;
  travelClass: string;
  seats: string[];
}

export interface BookingEmailPayload {
  reservationId: string;
  passengerCount: number;
  totalFare: string;
  journeys: BookingEmailJourney[];
}

@Injectable()
export class EmailService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EmailService.name);
  private readonly transporter: Transporter;
  private readonly enabled: boolean;
  private readonly mode: EmailDeliveryMode;
  private readonly verifyOnStartup: boolean;
  private readonly from: string;

  constructor(private readonly config: ConfigService) {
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
    const journeyLines = payload.journeys.flatMap((journey, index) => [
      '',
      `${index === 0 ? 'Outbound' : 'Return'} journey`,
      `Train: ${journey.trainName}`,
      `Date: ${journey.date}`,
      `From: ${journey.from}`,
      `To: ${journey.to}`,
      `Class: ${journey.travelClass}`,
      `Seats: ${journey.seats.join(', ')}`,
    ]);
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
      ].join('\n'),
    });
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
