import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailService } from '../src/email/email.service';
import { TicketService } from '../src/tickets/ticket.service';

function createService(mode: 'capture' | 'smtp' = 'smtp') {
  const config = new ConfigService({
      EMAIL_DELIVERY_ENABLED: 'true',
      EMAIL_DELIVERY_MODE: mode,
      SMTP_VERIFY_ON_STARTUP: 'false',
      SMTP_HOST: 'smtp.example.test',
      SMTP_PORT: '587',
      SMTP_REQUIRE_TLS: 'true',
      SMTP_FROM: 'Sri Lanka Rail Booking <sender@example.test>',
    });
  return new EmailService(config, new TicketService(config));
}

function replaceTransporter(service: EmailService, sendMail: jest.Mock) {
  (service as unknown as { transporter: unknown }).transporter = {
    sendMail,
    close: jest.fn(),
    verify: jest.fn(),
  };
}

describe('EmailService SMTP acceptance', () => {
  it('returns accepted only when the SMTP server accepts the intended recipient', async () => {
    const service = createService();
    const sendMail = jest.fn().mockResolvedValue({
      accepted: ['passenger@example.com'],
      rejected: [],
      messageId: '<provider-message-id@example.test>',
    });
    replaceTransporter(service, sendMail);

    await expect(service.sendVerificationOtp('Passenger@Example.com', '123456')).resolves.toEqual({
      status: 'accepted',
      mode: 'smtp',
      providerMessageId: '<provider-message-id@example.test>',
    });
    expect(sendMail.mock.calls[0][0].text).toContain('123456');
  });

  it('rejects a false-positive response that did not accept the recipient', async () => {
    const service = createService();
    replaceTransporter(
      service,
      jest.fn().mockResolvedValue({
        accepted: [],
        rejected: ['passenger@example.com'],
      }),
    );

    await expect(
      service.sendVerificationOtp('passenger@example.com', '123456'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('converts connection/authentication failures into a safe 503 error', async () => {
    const service = createService();
    replaceTransporter(service, jest.fn().mockRejectedValue(new Error('secret SMTP detail')));

    await expect(service.sendVerificationOtp('passenger@example.com', '123456')).rejects.toMatchObject({
      status: 503,
      message: 'The email service could not accept the message. Please try again later.',
    });
  });

  it('includes the required reservation details in the booking confirmation', async () => {
    const service = createService('capture');
    const sendMail = jest.fn().mockResolvedValue({
      accepted: ['passenger@example.com'],
      rejected: [],
      messageId: '<booking@example.test>',
    });
    replaceTransporter(service, sendMail);

    const acceptance = await service.sendBookingConfirmation('passenger@example.com', {
      reservationId: '7f1ebde0-fc41-4dbe-956a-a3406f6ea17d',
      passengerCount: 2,
      totalFare: '2400.00',
      journeys: [
        {
          trainName: 'Udarata Menike',
          date: '2026-08-10',
          from: 'Colombo Fort',
          to: 'Badulla',
          travelClass: 'second',
          seats: [
            { bookingId: '11111111-1111-4111-8111-111111111111', ticketCode: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', coachNumber: 'R2', seatNumber: '1' },
            { bookingId: '22222222-2222-4222-8222-222222222222', ticketCode: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', coachNumber: 'R2', seatNumber: '2' },
          ],
        },
      ],
    });

    expect(acceptance.mode).toBe('capture');
    const body = String(sendMail.mock.calls[0][0].text);
    for (const expected of [
      '2026-08-10',
      'Passengers: 2',
      'From: Colombo Fort',
      'To: Badulla',
      'Seat: R2-1',
      'Ticket code: aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    ]) {
      expect(body).toContain(expected);
    }
    expect(sendMail.mock.calls[0][0].attachments).toHaveLength(2);
    expect(sendMail.mock.calls[0][0].attachments[0].content.subarray(0, 8)).toEqual(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    );
  });

  it('emails only the cancelled scheduled journey with its seat QR ticket', async () => {
    const service = createService('capture');
    const sendMail = jest.fn().mockResolvedValue({
      accepted: ['passenger@example.com'], rejected: [], messageId: '<cancel@example.test>',
    });
    replaceTransporter(service, sendMail);

    await service.sendTripCancellation('passenger@example.com', {
      tripId: '33333333-3333-4333-8333-333333333333',
      reservationId: '44444444-4444-4444-8444-444444444444',
      trainName: 'Udarata Menike',
      date: '2026-08-10',
      departureAt: '2026-08-10T02:00:00.000Z',
      from: 'Colombo Fort',
      to: 'Kandy',
      seats: [{
        bookingId: '11111111-1111-4111-8111-111111111111',
        ticketCode: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        coachNumber: 'R2',
        seatNumber: '1',
      }],
    });

    const message = sendMail.mock.calls[0][0];
    expect(message.text).toContain('Only this scheduled train and its seat tickets were cancelled');
    expect(message.text).toContain('return journey remains active');
    expect(message.text).toContain('Ticket code: aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    expect(message.attachments).toHaveLength(1);
  });

});
