import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { RoutesService } from "./routes.service";
import { CreateRouteDto } from "./dto/create-route.dto";
import { CreateStationDto } from "./dto/create-station.dto";
import { CreateCoachDto } from "./dto/create-coach.dto";
import { CreateSeatDto } from "./dto/create-seat.dto";
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../auth/jwt.strategy';
import { AuditService } from '../audit/audit.service';

/**
 * Everything here is admin-configurable rather than hardcoded, per the
 * brief: the department can add coaches, seats, or extend the route without
 * a code change -- just authenticated admin API calls (or, in a real
 * deployment, an admin UI backed by these same endpoints).
 */
@ApiTags("routes")
@Controller()
export class RoutesController {
  constructor(
    private readonly routesService: RoutesService,
    private readonly audit: AuditService,
  ) {}

  @Get("routes")
  listRoutes() {
    return this.routesService.listRoutes();
  }

  @Get('stations')
  listNetworkStations() {
    return this.routesService.listNetworkStations();
  }

  @Post("routes")
  @ApiBearerAuth()
  @Roles("admin")
  @UseGuards(JwtAuthGuard, RolesGuard)
  async createRoute(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateRouteDto) {
    const route = await this.routesService.createRoute(dto);
    await this.audit.record({
      actorId: user.id,
      action: 'route.create',
      entityType: 'route',
      entityId: route.id,
    });
    return route;
  }

  @Get("routes/:routeId/stations")
  listStations(@Param("routeId", ParseIntPipe) routeId: number) {
    return this.routesService.listStations(routeId);
  }

  @Post("routes/:routeId/stations")
  @ApiBearerAuth()
  @Roles("admin")
  @UseGuards(JwtAuthGuard, RolesGuard)
  async addStation(
    @CurrentUser() user: AuthenticatedUser,
    @Param("routeId", ParseIntPipe) routeId: number,
    @Body() dto: CreateStationDto,
  ) {
    const station = await this.routesService.addStation(routeId, dto);
    await this.audit.record({
      actorId: user.id,
      action: 'station.create',
      entityType: 'station',
      entityId: station.id,
      metadata: { routeId },
    });
    return station;
  }

  @Get("routes/:routeId/coaches")
  listCoaches(@Param("routeId", ParseIntPipe) routeId: number) {
    return this.routesService.listCoaches(routeId);
  }

  @Post("routes/:routeId/coaches")
  @ApiBearerAuth()
  @Roles("admin")
  @UseGuards(JwtAuthGuard, RolesGuard)
  async addCoach(
    @CurrentUser() user: AuthenticatedUser,
    @Param("routeId", ParseIntPipe) routeId: number,
    @Body() dto: CreateCoachDto,
  ) {
    const coach = await this.routesService.addCoach(routeId, dto);
    await this.audit.record({
      actorId: user.id,
      action: 'coach.create',
      entityType: 'coach',
      entityId: coach.id,
      metadata: { routeId },
    });
    return coach;
  }

  @Get("coaches/:coachId/seats")
  listSeats(@Param("coachId", ParseIntPipe) coachId: number) {
    return this.routesService.listSeats(coachId);
  }

  @Post("coaches/:coachId/seats")
  @ApiBearerAuth()
  @Roles("admin")
  @UseGuards(JwtAuthGuard, RolesGuard)
  async addSeat(
    @CurrentUser() user: AuthenticatedUser,
    @Param("coachId", ParseIntPipe) coachId: number,
    @Body() dto: CreateSeatDto,
  ) {
    const seat = await this.routesService.addSeat(coachId, dto.seatNumber);
    await this.audit.record({
      actorId: user.id,
      action: 'seat.create',
      entityType: 'seat',
      entityId: seat.id,
      metadata: { coachId },
    });
    return seat;
  }
}
