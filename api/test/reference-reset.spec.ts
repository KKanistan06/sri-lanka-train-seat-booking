import { REFERENCE_RESET_STATEMENTS } from '../scripts/seed';

describe('Reference data reset policy', () => {
  it('removes passenger and operational data without deleting administrator accounts', () => {
    expect(REFERENCE_RESET_STATEMENTS).toContain("DELETE FROM users WHERE role = 'passenger'");
    expect(REFERENCE_RESET_STATEMENTS).toContain('DELETE FROM bookings');
    expect(REFERENCE_RESET_STATEMENTS).toContain('DELETE FROM trips');
    expect(REFERENCE_RESET_STATEMENTS).not.toContain('DELETE FROM users');
  });
});
