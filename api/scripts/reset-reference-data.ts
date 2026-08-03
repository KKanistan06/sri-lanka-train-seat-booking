/**
 * Explicit local reset for assessment/demo data.
 *
 * This command is intentionally separate from normal startup seeding. It
 * refuses production and requires an exact confirmation value so restarting
 * the application can never silently delete passenger or booking records.
 */
import { seedDatabase } from './seed';

seedDatabase({ reset: true }).catch((error) => {
  console.error(error);
  process.exit(1);
});
