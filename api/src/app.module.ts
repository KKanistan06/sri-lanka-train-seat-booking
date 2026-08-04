import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { DbModule } from './db/db.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { RoutesModule } from './routes/routes.module';
import { TripsModule } from './trips/trips.module';
import { BookingsModule } from './bookings/bookings.module';
import { AdminModule } from './admin/admin.module';
import { FareModule } from './fare/fare.module';
import { HealthModule } from './health/health.module';
import { validateEnvironment } from './config/environment';
import { AuditModule } from './audit/audit.module';
import { EmailModule } from './email/email.module';
import { ProfileModule } from './profile/profile.module';
import { TicketsModule } from './tickets/tickets.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]), // sane global default; specific
    // endpoints (auth, bookings) override this with tighter per-route limits.
    DbModule,
    AuditModule,
    TicketsModule,
    EmailModule,
    HealthModule,
    AuthModule,
    ProfileModule,
    UsersModule,
    RoutesModule,
    FareModule,
    TripsModule,
    BookingsModule,
    AdminModule,
  ],
  providers: [
    ThrottlerGuard,
    {
      provide: APP_GUARD,
      useExisting: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
