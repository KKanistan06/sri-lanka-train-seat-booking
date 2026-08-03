import { IsString, MinLength } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

export class CreateSeatDto {
  @ApiProperty({ example: "14" })
  @IsString()
  @MinLength(1)
  seatNumber!: string;
}
