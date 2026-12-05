import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import {
  verifySupabaseToken,
  type AuthenticatedRequest,
  type SupabaseIdentity,
} from './middleware/requireAuth';

@Injectable()
export class SupabaseAuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    const header = Array.isArray(authorization) ? authorization[0] : authorization;

    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Token no proporcionado');
    }

    let identity: SupabaseIdentity;
    try {
      identity = await verifySupabaseToken(header.slice(7).trim());
    } catch {
      throw new UnauthorizedException('Token inválido o no verificado');
    }

    if (!identity.emailVerified) {
      throw new ForbiddenException('Verifica tu correo antes de continuar');
    }

    request.authIdentity = identity;
    return true;
  }
}
