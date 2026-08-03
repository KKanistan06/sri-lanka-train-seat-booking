import { Global, Module } from '@nestjs/common';
import { EmailService } from './email.service';
import { NotificationOutboxService } from './notification-outbox.service';

@Global()
@Module({
  providers: [EmailService, NotificationOutboxService],
  exports: [EmailService, NotificationOutboxService],
})
export class EmailModule {}
