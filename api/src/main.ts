import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/http-exception.filter';
import { ConfigService } from '@nestjs/config';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const logger = new Logger('Bootstrap');
  const configService = app.get(ConfigService);
  const allowedOrigins = configService
    .getOrThrow<string>('CORS_ORIGIN')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  app.use(cookieParser());
  app.use(
    helmet({
      // Swagger UI needs inline assets. Production deployments should normally
      // keep docs disabled and terminate a stricter CSP at the reverse proxy.
      contentSecurityPolicy: false,
    }),
  );

  if (configService.get<string>('TRUST_PROXY') === '1') {
    app.getHttpAdapter().getInstance().set('trust proxy', 1);
  }

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // strip unknown properties -- defense in depth against mass-assignment
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.useGlobalFilters(new AllExceptionsFilter());

  // Lets Docker/orchestrators send SIGTERM and have the pool/connections
  // close cleanly instead of being hard-killed mid-transaction.
  app.enableShutdownHooks();

  const swaggerEnabled =
    configService.get<string>('ENABLE_SWAGGER', 'true') === 'true' &&
    configService.get<string>('NODE_ENV') !== 'production';
  if (swaggerEnabled) {
    const config = new DocumentBuilder()
      .setTitle('Sri Lanka Segment-Based Train Seat Booking API')
      .setDescription(
        'Multi-line segment-based seat booking. Seeded schedules, consists, and fares are reference data, not live Sri Lanka Railways inventory.',
      )
      .setVersion('1.0.0')
      .addBearerAuth()
      .addCookieAuth('refresh_token')
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document);
    logger.log('Swagger docs available at /api/docs');
  }

  const port = configService.get<string>('PORT', '3000');
  await app.listen(port);
  logger.log(`API listening on port ${port}`);
}

bootstrap();
