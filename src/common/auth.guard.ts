import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

export type UserRole = 'ADMIN' | 'BUYER' | 'CASHIER' | 'ANALYST' | 'AI_AGENT';

export const ROLES_KEY = 'roles';
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

export const PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(PUBLIC_KEY, true);

@Injectable()
export class ApiKeyRbacGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest();
    const expectedKey = process.env.API_KEY || 'gourmet-demo-key-2026';
    const providedKey =
      (req.headers['x-api-key'] as string) ||
      (req.query?.apiKey as string) ||
      '';

    if (!providedKey || providedKey !== expectedKey) {
      throw new UnauthorizedException(
        'Missing or invalid x-api-key header. Demo key: gourmet-demo-key-2026',
      );
    }

    const roleHeader = String(
      req.headers['x-user-role'] || 'ADMIN',
    ).toUpperCase() as UserRole;
    const validRoles: UserRole[] = [
      'ADMIN',
      'BUYER',
      'CASHIER',
      'ANALYST',
      'AI_AGENT',
    ];
    if (!validRoles.includes(roleHeader)) {
      throw new ForbiddenException(`Invalid x-user-role: ${roleHeader}`);
    }

    req.userRole = roleHeader;
    req.actor = `${roleHeader === 'AI_AGENT' ? 'AI_AGENT' : 'USER'}:${(req.headers['x-actor-name'] as string) || roleHeader.toLowerCase()}`;

    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredRoles || requiredRoles.length === 0) return true;
    if (roleHeader === 'ADMIN' || requiredRoles.includes(roleHeader)) {
      return true;
    }

    throw new ForbiddenException(
      `Role ${roleHeader} is not permitted for this operation. Required: ${requiredRoles.join(', ')}`,
    );
  }
}
