import { IsInt, IsUUID, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateBookingDto {
  @ApiProperty({ description: 'id of the seat to book', example: 42 })
  @IsInt()
  seatId!: number;

  @ApiProperty({ description: 'sequence_index of the origin station', example: 0 })
  @IsInt()
  @Min(0)
  origin!: number;

  @ApiProperty({ description: 'sequence_index of the destination station', example: 3 })
  @IsInt()
  @Min(0)
  destination!: number;

  @ApiProperty({
    description:
      'Client-generated UUID, stable across retries of the same booking attempt. Lets a ' +
      'network-timeout retry safely return the original booking instead of erroring or ' +
      'double-booking. See README.md, "Concurrency model".',
    example: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
  })
  @IsUUID()
  idempotencyKey!: string;
}
