import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class SearchJourneysDto {
  @IsDateString()
  date!: string;

  @IsString()
  @MaxLength(120)
  from!: string;

  @IsString()
  @MaxLength(120)
  to!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  passengers!: number;

  @IsOptional()
  @IsDateString()
  returnDate?: string;
}
