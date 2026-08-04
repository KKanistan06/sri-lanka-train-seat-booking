import { randomUUID } from 'crypto';
import { INestApplication, ServiceUnavailableException, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { EmailService } from '../src/email/email.service';

describe('Authentication and role isolation', () => {
  let app: INestApplication;
  let pool: Pool;
  let adminToken: string;
  let passengerToken: string;
  const verificationCodes = new Map<string, string>();
  const createdEmails = new Set<string>();
  const emailService = {
    sendVerificationOtp: async (email: string, otp: string) => {
      verificationCodes.set(email, otp);
      return { status: 'accepted' as const, mode: 'smtp' as const, providerMessageId: 'test-otp' };
    },
    sendBookingConfirmation: async () => ({
      status: 'accepted' as const,
      mode: 'smtp' as const,
      providerMessageId: 'test-booking',
    }),
    sendTripCancellation: async () => ({
      status: 'accepted' as const,
      mode: 'smtp' as const,
      providerMessageId: 'test-cancellation',
    }),
  };

  function testEmail(prefix: string): string {
    const email = `${prefix}-${randomUUID()}@test.local`;
    createdEmails.add(email);
    return email;
  }

  async function registerPassenger(email: string) {
    const normalizedEmail = email.toLowerCase();
    createdEmails.add(normalizedEmail);
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        firstName: 'Test',
        lastName: 'Passenger',
        email: normalizedEmail,
        password: 'Passenger123!',
      })
      .expect(202);
    const otp = verificationCodes.get(normalizedEmail);
    expect(otp).toMatch(/^\d{6}$/);
    return request(app.getHttpServer())
      .post('/auth/verify-email')
      .send({ email: normalizedEmail, otp })
      .expect(201);
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(EmailService)
      .useValue(emailService)
      .compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const adminEmail = testEmail('admin');
    const password = 'AdminTest123!';
    await pool.query(
      `INSERT INTO users (email, password_hash, role) VALUES ($1, $2, 'admin')`,
      [adminEmail, await bcrypt.hash(password, 12)],
    );

    const adminLogin = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: adminEmail, password })
      .expect(200);
    adminToken = adminLogin.body.accessToken;

    const passengerRegistration = await registerPassenger(
      testEmail('passenger'),
    );
    passengerToken = passengerRegistration.body.accessToken;
  });

  afterAll(async () => {
    const emails = [...createdEmails];
    if (emails.length > 0) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          'DELETE FROM email_verification_challenges WHERE lower(email) = ANY($1::text[])',
          [emails],
        );
        const users = await client.query<{ id: string }>(
          'SELECT id FROM users WHERE lower(email) = ANY($1::text[])',
          [emails],
        );
        const userIds = users.rows.map((row) => row.id);
        if (userIds.length > 0) {
          await client.query(
            `DELETE FROM notification_outbox
             WHERE message_key IN (
               SELECT 'booking:' || id::text
               FROM reservations
               WHERE passenger_id = ANY($1::uuid[])
             )`,
            [userIds],
          );
          await client.query(
            'DELETE FROM bookings WHERE passenger_id = ANY($1::uuid[])',
            [userIds],
          );
          await client.query(
            'DELETE FROM reservations WHERE passenger_id = ANY($1::uuid[])',
            [userIds],
          );
          await client.query(
            'DELETE FROM audit_logs WHERE actor_id = ANY($1::uuid[])',
            [userIds],
          );
          await client.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
        }
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }
    verificationCodes.clear();
    await pool.end();
    await app.close();
  });

  it('returns no refresh token in JSON and sets an HttpOnly SameSite cookie', async () => {
    const response = await registerPassenger(testEmail('cookie'));

    expect(response.body.refreshToken).toBeUndefined();
    expect(response.body.user.role).toBe('passenger');
    const cookie = response.headers['set-cookie']?.[0] ?? '';
    expect(cookie).toContain('refresh_token=');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
  });

  it('rejects passengers from administrator APIs', async () => {
    await request(app.getHttpServer())
      .get('/admin/summary')
      .set('Authorization', `Bearer ${passengerToken}`)
      .expect(403);
  });

  it('rejects passengers from the administrator ticket-verification endpoint', async () => {
    await request(app.getHttpServer())
      .post('/admin/tickets/verify')
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ scannedValue: randomUUID() })
      .expect(403);
  });

  it('rejects passengers from cancelling scheduled trains', async () => {
    await request(app.getHttpServer())
      .patch(`/trips/${randomUUID()}/cancel`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .expect(403);
  });

  it('rejects administrators from passenger booking APIs', async () => {
    await request(app.getHttpServer())
      .get('/bookings/me')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);
  });

  it('allows administrators to use administrator APIs', async () => {
    const response = await request(app.getHttpServer())
      .get('/admin/summary')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(typeof response.body.routeCount).toBe('number');
  });

  it('rotates refresh tokens and revokes the session family when an old token is reused', async () => {
    const registration = await registerPassenger(testEmail('rotation'));
    const firstCookie = registration.headers['set-cookie'][0].split(';')[0];

    const refreshed = await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Cookie', firstCookie)
      .expect(200);
    const replacementCookie = refreshed.headers['set-cookie'][0].split(';')[0];
    expect(replacementCookie).not.toBe(firstCookie);

    await request(app.getHttpServer()).post('/auth/refresh').set('Cookie', firstCookie).expect(401);
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Cookie', replacementCookie)
      .expect(401);
  });

  it('enforces the password policy at the validation boundary', async () => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        firstName: 'Short',
        lastName: 'Password',
        email: testEmail('short'),
        password: 'shortpass',
      })
      .expect(400);
  });

  it('does not create an account until the emailed OTP is verified', async () => {
    const email = testEmail('otp');
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        firstName: 'Email',
        lastName: 'Verification',
        email,
        password: 'Passenger123!',
      })
      .expect(202);

    const beforeVerification = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    expect(beforeVerification.rowCount).toBe(0);

    await request(app.getHttpServer())
      .post('/auth/verify-email')
      .send({ email, otp: verificationCodes.get(email) })
      .expect(201);

    const afterVerification = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    expect(afterVerification.rowCount).toBe(1);
  });

  it('does not retain an OTP challenge or claim success when SMTP rejects delivery', async () => {
    const email = testEmail('smtp-failure');
    const successfulSender = emailService.sendVerificationOtp;
    emailService.sendVerificationOtp = async () => {
      throw new ServiceUnavailableException('SMTP unavailable');
    };

    try {
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({
          firstName: 'Delivery',
          lastName: 'Failure',
          email,
          password: 'Passenger123!',
        })
        .expect(503);
    } finally {
      emailService.sendVerificationOtp = successfulSender;
    }

    const challenge = await pool.query(
      'SELECT id FROM email_verification_challenges WHERE lower(email) = lower($1)',
      [email],
    );
    expect(challenge.rowCount).toBe(0);
  });

  it('rate-limits repeated registration-code requests for the same email', async () => {
    const email = testEmail('cooldown');
    const body = {
      firstName: 'Rate',
      lastName: 'Limited',
      email,
      password: 'Passenger123!',
    };

    await request(app.getHttpServer()).post('/auth/register').send(body).expect(202);
    await request(app.getHttpServer()).post('/auth/register').send(body).expect(429);
  });

  it('updates only the passenger profile and revokes old sessions after a password change', async () => {
    const email = testEmail('profile');
    const currentPassword = 'Passenger123!';
    const newPassword = 'UpdatedPassenger123!';
    const registration = await registerPassenger(email);
    const token = registration.body.accessToken;

    const updated = await request(app.getHttpServer())
      .patch('/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ firstName: 'Updated', lastName: 'Passenger', phone: '+94771234567' })
      .expect(200);
    expect(updated.body).toMatchObject({
      email,
      firstName: 'Updated',
      lastName: 'Passenger',
      phone: '+94771234567',
    });

    await request(app.getHttpServer())
      .post('/profile/password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword, newPassword })
      .expect(204);

    await request(app.getHttpServer())
      .get('/profile')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: currentPassword })
      .expect(401);
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: newPassword })
      .expect(200);
  });
});
