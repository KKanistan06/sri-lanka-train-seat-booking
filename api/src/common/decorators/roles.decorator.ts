import { SetMetadata } from "@nestjs/common";

export const ROLES_KEY = "roles";
export type AppRole = "passenger" | "admin";

/**
 * Attach to a controller/handler to restrict access, e.g.:
 *   @Roles("admin")
 *   @UseGuards(JwtAuthGuard, RolesGuard)
 */
export const Roles = (...roles: AppRole[]) => SetMetadata(ROLES_KEY, roles);
