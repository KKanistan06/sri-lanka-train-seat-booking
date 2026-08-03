import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class ReservationJourneyDto {
  @IsUUID()
  tripId!: string;

  @IsInt()
  @Min(0)
  origin!: number;

  @IsInt()
  @Min(0)
  destination!: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsInt({ each: true })
  seatIds!: number[];

  @IsOptional()
  @IsIn(['first', 'second', 'third'])
  travelClass?: 'first' | 'second' | 'third';
}

export class CreateReservationDto {
  @IsInt()
  @Min(1)
  @Max(5)
  passengerCount!: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2)
  @ValidateNested({ each: true })
  @Type(() => ReservationJourneyDto)
  journeys!: ReservationJourneyDto[];

  @IsUUID()
  idempotencyKey!: string;
}
