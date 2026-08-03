import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../auth/jwt.strategy';
import { BookingsService } from './bookings.service';
import { CreateBookingDto } from './dto/create-booking.dto';

@ApiTags('bookings')
@ApiBearerAuth()
@Roles('passenger')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class BookingsController {
  constructor(private readonly bookingsService: BookingsService) {}

  @Post('trips/:tripId/bookings')
  @HttpCode(HttpStatus.CREATED)
  // Tighter limit than general reads: this is also the endpoint most exposed
  // to scripted seat-grabbing at booking-window-opens time.
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  bookSeat(
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateBookingDto,
  ) {
    return this.bookingsService.bookSeat(tripId, user, dto);
  }

  @Get('bookings/me')
  listMyBookings(@CurrentUser() user: AuthenticatedUser) {
    return this.bookingsService.listForPassenger(user.id);
  }

  @Delete('bookings/:bookingId')
  cancelBooking(
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.bookingsService.cancelBooking(bookingId, user);
  }
}
