import { IsEmail, Matches, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class VerifyEmailDto {
  @ApiProperty({ example: 'passenger@example.com' })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: '123456' })
  @Matches(/^\d{6}$/)
  otp!: string;
}

export class ResendVerificationDto {
  @ApiProperty({ example: 'passenger@example.com' })
  @IsEmail()
  @MaxLength(254)
  email!: string;
}
