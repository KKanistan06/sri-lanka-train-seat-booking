import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateTripDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  routeId!: number;

  @ApiProperty({ example: '2026-08-20' })
  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  departureDate!: string;

  @ApiProperty({ example: '2026-08-21' })
  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  arrivalDate!: string;

  @ApiProperty({ example: 'Yal Devi' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  trainName!: string;

  @ApiProperty({ example: 'NORTH-101', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  serviceCode?: string;

  @ApiProperty({ example: '05:45' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  departureTime!: string;

  @ApiProperty({ example: '14:12' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  arrivalTime!: string;

  @ApiProperty({ enum: ['forward', 'reverse'] })
  @IsIn(['forward', 'reverse'])
  direction!: 'forward' | 'reverse';
}