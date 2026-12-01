import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import {
  authProviderFromHeader,
  verifyAuthToken,
  type AuthenticatedRequest,
} from './middleware/requireAuth';

@Injectable()
export class FirebaseAuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    const header = Array.isArray(authorization) ? authorization[0] : authorization;

    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Token no proporcionado');
    }

    try {
      const provider = authProviderFromHeader(request.headers['x-auth-provider']);
      const identity = await verifyAuthToken(header.slice(7).trim(), provider);
      if (!identity.emailVerified) {
        throw new ForbiddenException('Verifica tu correo antes de continuar');
      }
      request.authIdentity = identity;
      if (identity.provider === 'firebase') request.firebaseUser = identity;
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      throw new UnauthorizedException('Token inválido o no verificado');
    }
  }
}
