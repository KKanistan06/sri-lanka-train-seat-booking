import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class AvailabilityQueryDto {
  @ApiProperty({ description: 'sequence_index of the origin station', example: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  origin!: number;

  @ApiProperty({ description: 'sequence_index of the destination station', example: 5 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  destination!: number;

  @ApiProperty({ enum: ['first', 'second', 'third'], required: false })
  @IsOptional()
  @IsIn(['first', 'second', 'third'])
  travelClass?: 'first' | 'second' | 'third';
}
