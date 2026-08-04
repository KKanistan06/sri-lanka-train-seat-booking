import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { TripsService } from './trips.service';
import { CreateTripDto } from './dto/create-trip.dto';
import { AvailabilityQueryDto } from './dto/availability-query.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../auth/jwt.strategy';
import { AuditService } from '../audit/audit.service';
import { SearchJourneysDto } from './dto/search-journeys.dto';

@ApiTags('trips')
@Controller('trips')
export class TripsController {
  constructor(
    private readonly tripsService: TripsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  listTrips(@Query('routeId') routeId?: string) {
    return this.tripsService.listTrips(routeId ? Number(routeId) : undefined);
  }

  @Get('search')
  searchJourneys(@Query() query: SearchJourneysDto) {
    return this.tripsService.searchJourneys(query);
  }

  @Post()
  @ApiBearerAuth()
  @Roles('admin')
  @UseGuards(JwtAuthGuard, RolesGuard)
  async createTrip(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateTripDto) {
    const trip = await this.tripsService.createTrip(dto);
    await this.audit.record({
      actorId: user.id,
      action: 'trip.create',
      entityType: 'trip',
      entityId: trip.id,
      metadata: {
        routeId: dto.routeId,
        departureDate: dto.departureDate,
        arrivalDate: dto.arrivalDate,
        trainName: dto.trainName,
        departureTime: dto.departureTime,
        arrivalTime: dto.arrivalTime,
        direction: dto.direction,
      },
    });
    return trip;
  }

  @Patch(':tripId/cancel')
  @ApiBearerAuth()
  @Roles('admin')
  @UseGuards(JwtAuthGuard, RolesGuard)
  async cancelTrip(
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const result = await this.tripsService.cancelTrip(tripId);
    await this.audit.record({
      actorId: user.id,
      action: 'trip.cancel',
      entityType: 'trip',
      entityId: tripId,
      metadata: {
        routeId: result.routeId,
        trainName: result.trainName,
        departureDate: result.departureDate,
        cancelledReservations: result.cancelledReservations,
        fullyCancelledReservations: result.fullyCancelledReservations,
        partiallyCancelledReservations: result.partiallyCancelledReservations,
        cancelledBookings: result.cancelledBookings,
        cancellationEmailsQueued: result.cancellationEmailsQueued,
      },
    });
    return result;
  }

  @Get(':tripId/availability')
  getAvailability(
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Query() query: AvailabilityQueryDto,
  ) {
    return this.tripsService.getAvailability(
      tripId,
      query.origin,
      query.destination,
      query.travelClass,
    );
  }
}