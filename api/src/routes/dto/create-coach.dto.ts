import { IsIn, IsString, MinLength } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

export class CreateCoachDto {
  @ApiProperty({ example: "R1" })
  @IsString()
  @MinLength(1)
  coachNumber!: string;

  @ApiProperty({ enum: ["reserved", "unreserved"], example: "reserved" })
  @IsIn(["reserved", "unreserved"])
  type!: "reserved" | "unreserved";
}
