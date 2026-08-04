import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminService } from './admin.service';
import { RevenueQueryDto } from './dto/revenue-query.dto';
import { AuditLogQueryDto } from './dto/audit-log-query.dto';
import { VerifyTicketDto } from './dto/verify-ticket.dto';

@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('trips/:tripId/occupancy')
  getOccupancy(@Param('tripId', ParseUUIDPipe) tripId: string) {
    return this.adminService.getOccupancy(tripId);
  }

  @Get('revenue')
  getRevenue(@Query() query: RevenueQueryDto) {
    return this.adminService.getRevenue({
      routeId: query.routeId,
      from: query.from,
      to: query.to,
      page: query.page,
      pageSize: query.pageSize,
    });
  }

  @Get('summary')
  getSummary() {
    return this.adminService.getSummary();
  }


  @Post('tickets/verify')
  verifyTicket(@Body() dto: VerifyTicketDto) {
    return this.adminService.verifyTicket(dto.scannedValue);
  }

  @Get('audit-logs')
  getAuditLogs(@Query() query: AuditLogQueryDto) {
    return this.adminService.getAuditLogs(query.limit ?? 50);
  }
}
