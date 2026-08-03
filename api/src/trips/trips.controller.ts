import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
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

  @Post()
  @ApiBearerAuth()
  @Roles('admin')
  @UseGuards(JwtAuthGuard, RolesGuard)
  async createTrip(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateTripDto) {
    const trip = await this.tripsService.createTrip(dto.routeId, dto.departureDate);
    await this.audit.record({
      actorId: user.id,
      action: 'trip.create',
      entityType: 'trip',
      entityId: trip.id,
      metadata: { routeId: dto.routeId, departureDate: dto.departureDate },
    });
    return trip;
  }

  @Get(':tripId/availability')
  getAvailability(
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Query() query: AvailabilityQueryDto,
  ) {
    return this.tripsService.getAvailability(tripId, query.origin, query.destination);
  }
}
