import { IsDateString, IsInt } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateTripDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  routeId!: number;

  @ApiProperty({ example: '2026-08-20' })
  @IsDateString()
  departureDate!: string;
}
