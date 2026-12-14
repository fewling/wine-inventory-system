import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { timingSafeEqual } from 'crypto';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { Role } from '../enums/role.enum';

export interface RequestWithContext extends Request {
  userRole?: Role;
  requestId?: string;
}

const VALID_ROLES = new Set<string>(Object.values(Role));

@Injectable()
export class ApiKeyRbacGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithContext>();

    const rawApiKey = request.headers['x-api-key'];
    const providedKey = Array.isArray(rawApiKey) ? rawApiKey[0] : rawApiKey;
    const expectedKey = process.env.API_KEY || 'wine-demo-key-2026';

    if (!providedKey || typeof providedKey !== 'string') {
      throw new UnauthorizedException('Missing API key');
    }

    const providedBuf = Buffer.from(providedKey, 'utf8');
    const expectedBuf = Buffer.from(expectedKey, 'utf8');
    if (
      providedBuf.length !== expectedBuf.length ||
      !timingSafeEqual(providedBuf, expectedBuf)
    ) {
      throw new UnauthorizedException('Invalid API key');
    }

    const rawRole = request.headers['x-user-role'];
    const roleHeader = Array.isArray(rawRole) ? rawRole[0] : rawRole;
    if (!roleHeader || typeof roleHeader !== 'string') {
      throw new ForbiddenException('Missing x-user-role header');
    }

    const normalizedRole = roleHeader.trim().toUpperCase();
    if (!VALID_ROLES.has(normalizedRole)) {
      throw new ForbiddenException('Unrecognized user role');
    }

    const role = normalizedRole as Role;
    request.userRole = role;

    const requiredRoles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (requiredRoles && requiredRoles.length > 0 && !requiredRoles.includes(role)) {
      throw new ForbiddenException('Role is not authorized for this resource');
    }

    return true;
  }
}
