import { Global, Module } from '@nestjs/common';
import { TicketService } from './ticket.service';

@Global()
@Module({
  providers: [TicketService],
  exports: [TicketService],
})
export class TicketsModule {}
