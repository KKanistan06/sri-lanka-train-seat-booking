import { IsEmail, MaxLength, MinLength } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

export class RegisterDto {
  @ApiProperty({ example: "passenger@example.com" })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: "StrongPass123!", minLength: 12, maxLength: 72 })
  @MinLength(12)
  @MaxLength(72)
  password!: string;
}
