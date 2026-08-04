import { IsString, MaxLength, MinLength } from 'class-validator';

export class VerifyTicketDto {
  @IsString()
  @MinLength(10)
  @MaxLength(160)
  scannedValue!: string;
}
