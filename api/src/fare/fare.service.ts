import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../db/db.module';

type QueryExecutor = Pick<Pool | PoolClient, 'query'>;
export type TravelClass = 'first' | 'second' | 'third';

const CLASS_MULTIPLIER: Record<TravelClass, number> = {
  first: 2,
  second: 1.5,
  third: 1,
};

@Injectable()
export class FareService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * Sums every configured segment between origin (inclusive) and destination
   * (exclusive). BookingService supplies its transaction client so the fare
   * read and booking insert share one database transaction and connection.
   */
  async calculateFare(
    routeId: number,
    originIdx: number,
    destIdx: number,
    executor: QueryExecutor = this.pool,
    travelClass: TravelClass = 'third',
  ): Promise<number> {
    if (destIdx === originIdx) {
      throw new BadRequestException('Origin and destination must be different stations');
    }
    const lowerIndex = Math.min(originIdx, destIdx);
    const upperIndex = Math.max(originIdx, destIdx);

    const { rows } = await executor.query<{ rate: string }>(
      `SELECT rate
       FROM segment_fares
       WHERE route_id = $1
         AND from_sequence_index >= $2
         AND from_sequence_index < $3
       ORDER BY from_sequence_index`,
      [routeId, lowerIndex, upperIndex],
    );

    if (rows.length !== upperIndex - lowerIndex) {
      throw new BadRequestException(
        'Fare data is incomplete for one or more segments of this leg. Contact an administrator.',
      );
    }

    const total =
      rows.reduce((sum, row) => sum + Number(row.rate), 0) * CLASS_MULTIPLIER[travelClass];
    return Math.round(total * 100) / 100;
  }
}
