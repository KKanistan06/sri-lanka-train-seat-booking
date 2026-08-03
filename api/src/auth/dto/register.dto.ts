import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ApiProperty } from "@nestjs/swagger";

export class RegisterDto {
  @ApiProperty({ example: 'Kasun' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  firstName!: string;

  @ApiProperty({ example: 'Perera' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  lastName!: string;

  @ApiProperty({ example: "passenger@example.com" })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: "StrongPass123!", minLength: 12, maxLength: 72 })
  @MinLength(12)
  @MaxLength(72)
  password!: string;

  @ApiProperty({ example: '+94771234567', required: false })
  @IsOptional()
  @Matches(/^\+?[0-9 ()-]{7,20}$/)
  phone?: string;
}
