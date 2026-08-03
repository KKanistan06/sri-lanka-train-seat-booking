import { IsBoolean, IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

export class CreateRouteDto {
  @ApiProperty({ example: "Colombo Fort - Badulla" })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ example: "MAIN" })
  @IsString()
  @Matches(/^[A-Z0-9_-]{2,20}$/)
  code!: string;

  @ApiProperty({ required: false, description: "Authoritative source URL or feed identifier" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  dataSource?: string;

  @ApiProperty({ default: true })
  @IsOptional()
  @IsBoolean()
  isReferenceData?: boolean;
}
