import { randomUUID } from 'crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module';

describe('Authentication and role isolation', () => {
  let app: INestApplication;
  let pool: Pool;
  let adminToken: string;
  let passengerToken: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const adminEmail = `admin-${randomUUID()}@test.local`;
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

    const passengerRegistration = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `passenger-${randomUUID()}@test.local`, password: 'Passenger123!' })
      .expect(201);
    passengerToken = passengerRegistration.body.accessToken;
  });

  afterAll(async () => {
    await pool.end();
    await app.close();
  });

  it('returns no refresh token in JSON and sets an HttpOnly SameSite cookie', async () => {
    const response = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `cookie-${randomUUID()}@test.local`, password: 'Passenger123!' })
      .expect(201);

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
    const registration = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: `rotation-${randomUUID()}@test.local`, password: 'Passenger123!' })
      .expect(201);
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
      .send({ email: `short-${randomUUID()}@test.local`, password: 'shortpass' })
      .expect(400);
  });
});
