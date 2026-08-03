import { IsInt, IsOptional, IsString, Min, MinLength } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

export class CreateStationDto {
  @ApiProperty({ example: "Kandy" })
  @IsString()
  @MinLength(2)
  name!: string;

  @ApiProperty({ description: "0-based order of this station along the route", example: 3 })
  @IsInt()
  @Min(0)
  sequenceIndex!: number;

  @ApiProperty({
    required: false,
    nullable: true,
    description: "Official cumulative distance from the route origin, in km; null when unpublished",
    example: 121,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  distanceKm?: number | null;
}
