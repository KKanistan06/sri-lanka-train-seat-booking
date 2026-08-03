import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import { AuthenticatedUser } from "../../auth/jwt.strategy";

/**
 * Pulls the authenticated user (attached by JwtStrategy.validate) off the
 * request, so controllers never have to reach into req.user directly.
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const request = ctx.switchToHttp().getRequest();
    return request.user;
  },
);
